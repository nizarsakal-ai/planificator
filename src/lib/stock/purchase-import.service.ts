/**
 * Achat créé depuis une facture fournisseur importée (rubrique Achats, « Importer une facture »).
 *
 * UNE transaction : fournisseur retrouvé ou créé, facture fournisseur enregistrée EN ATTENTE (la validation comptable
 * reste une décision humaine, inchangée), commande d'achat passée, réception totale liée à la facture, entrée en stock
 * des lignes rattachées à un article. Un refus à n'importe quelle étape annule tout : jamais de facture sans achat,
 * ni de stock sans pièce.
 *
 * Après la transaction (comme toute réception) : fiches Matériel des articles du catalogue suivis à l'unité
 * (`afterGoodsReceipt`), puis une fiche par unité pour les lignes marquées « Matériel ». Une fiche qui ne peut pas
 * être créée ne remet pas l'achat en cause : elle est comptée et signalée.
 *
 * Toute lecture et écriture est bornée par `ctx.companyId` (société de la session).
 */
import type { PrismaClient } from "@prisma/client"
import { eventShortCode } from "@/components/equipment/event-catalog"
import type { OcrExtraction } from "@/lib/accounting/c5/ocr-provider"
import { createSupplierInvoice, findOrCreateSupplier, findValidatedDuplicates, type SupplierInvoiceInput } from "@/lib/accounting/c5/supplier-invoice.service"
import { serverNow } from "@/lib/billing/clock"
import { withLifecycleAbort } from "@/lib/billing/lifecycle-abort"
import { formatEuro } from "@/lib/billing/money"
import { isEquipmentRentalEnabled } from "@/lib/equipment/equipment-feature-flag"
import { createEquipment } from "@/lib/equipment/equipment.service"
import { afterGoodsReceipt, nextEquipmentNumbers } from "@/lib/integration/event-sync"
import { MAX_INVOICE_LINES } from "@/lib/stock/invoice-lines"
import {
  createPurchaseOrderTx, ensurePurchasedArticleTx, markOrderedTx, receiveGoodsTx, runStockTransaction, stockRefusal,
  type PurchaseOrderLineInput, type StockResult, type StockServiceContext,
} from "@/lib/stock/stock.service"

type Db = PrismaClient

/** Destination d'une ligne : dépense seule, article existant, nouvel article de stock, ou fiches Matériel à l'unité. */
export type PurchaseImportLineKind = "none" | "article" | "new" | "equipment"
export interface PurchaseImportLine {
  kind: PurchaseImportLineKind
  /** Obligatoire quand `kind` vaut "article". */
  articleId?: string | null
  designation: string
  quantityMilli: number
  unitPriceCents: number
}
export interface PurchaseImportInput {
  invoice: SupplierInvoiceInput
  fileId: string | null
  ocr: OcrExtraction | null
  warehouseId: string
  worksiteId?: string | null
  lines: PurchaseImportLine[]
}
export interface PurchaseImportOutcome {
  orderId: string
  orderNumber: string
  receiptNumber: string
  supplierInvoiceId: string
  stockLines: number
  equipmentCreated: number
  equipmentFailed: number
}

export const MAX_EQUIPMENT_UNITS = 200
export const PURCHASE_IMPORT_ERRORS = {
  noLines: "Ajoutez au moins une ligne à l'achat.",
  tooManyLines: `Trop de lignes (${MAX_INVOICE_LINES} au plus).`,
  equipmentDisabled: "Le suivi du matériel n'est pas activé pour cette société.",
  duplicate: "Une facture validée porte déjà ce numéro pour ce fournisseur et ce montant : achat non importé.",
} as const

const dateFr = new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" })

/** Contrôle pur des lignes (testable) : message du premier refus, ou null. */
export function validatePurchaseImportLines(lines: readonly PurchaseImportLine[], equipmentEnabled: boolean): string | null {
  if (lines.length === 0) return PURCHASE_IMPORT_ERRORS.noLines
  if (lines.length > MAX_INVOICE_LINES) return PURCHASE_IMPORT_ERRORS.tooManyLines
  let units = 0
  for (const [i, l] of lines.entries()) {
    const n = i + 1
    if (!l.designation.trim()) return `Désignation manquante (ligne ${n}).`
    if (!Number.isSafeInteger(l.quantityMilli) || l.quantityMilli <= 0 || l.quantityMilli > 1_000_000_000) return `Quantité invalide (ligne ${n}).`
    if (!Number.isSafeInteger(l.unitPriceCents) || l.unitPriceCents < 0 || l.unitPriceCents > 2_000_000_000) return `Prix unitaire invalide (ligne ${n}).`
    if (l.kind === "article" && !l.articleId) return `Article manquant (ligne ${n}).`
    if (l.kind === "equipment") {
      if (!equipmentEnabled) return PURCHASE_IMPORT_ERRORS.equipmentDisabled
      if (l.quantityMilli % 1000 !== 0) return `Matériel : la quantité doit être un nombre entier d'unités (ligne ${n}).`
      units += l.quantityMilli / 1000
    }
  }
  if (units > MAX_EQUIPMENT_UNITS) return `Matériel : ${MAX_EQUIPMENT_UNITS} fiches au plus par import.`
  return null
}

export async function importPurchaseFromInvoice(db: Db, ctx: StockServiceContext, input: PurchaseImportInput): Promise<StockResult<PurchaseImportOutcome>> {
  const invalid = validatePurchaseImportLines(input.lines, isEquipmentRentalEnabled())
  if (invalid) return { ok: false, error: invalid }
  // Même pièce déjà validée en comptabilité : l'importer de nouveau doublerait l'achat et le stock.
  const [duplicate] = await findValidatedDuplicates(db, ctx, [{ number: input.invoice.number, supplierName: input.invoice.supplierName, siret: input.invoice.siret, totalTTCCents: input.invoice.totalTTCCents }])
  if (duplicate) return { ok: false, error: PURCHASE_IMPORT_ERRORS.duplicate }

  const now = serverNow()
  const committed = await withLifecycleAbort(() => runStockTransaction(db, async (tx) => {
    const supplier = await findOrCreateSupplier(tx, ctx, { name: input.invoice.supplierName, siret: input.invoice.siret })
    const active = await tx.supplier.findFirst({ where: { id: supplier.id, companyId: ctx.companyId }, select: { active: true } })
    if (!active?.active) stockRefusal(`Le fournisseur « ${supplier.name} » est désactivé : réactivez-le avant d'importer cet achat.`)
    const invoice = await createSupplierInvoice(tx, ctx, input.invoice, { fileId: input.fileId, ocr: input.ocr })
    if (!invoice.ok) return stockRefusal(invoice.error)
    // Fournisseur rattaché dès l'import : la réception n'accepte qu'une facture du fournisseur de la commande.
    await tx.supplierInvoice.updateMany({ where: { id: invoice.value.id, companyId: ctx.companyId, status: "PENDING" }, data: { supplierId: supplier.id } })

    const orderLines: PurchaseOrderLineInput[] = []
    for (const l of input.lines) {
      const articleId = l.kind === "article" ? l.articleId! : l.kind === "new" ? await ensurePurchasedArticleTx(tx, ctx, { designation: l.designation, unitPriceCents: l.unitPriceCents }) : null
      orderLines.push({ articleId, designation: l.designation, quantityMilli: l.quantityMilli, unitPriceCents: l.unitPriceCents })
    }
    const order = await createPurchaseOrderTx(tx, ctx, {
      supplierId: supplier.id, warehouseId: input.warehouseId, worksiteId: input.worksiteId ?? null,
      notes: `Achat importé de la facture ${input.invoice.number.trim().slice(0, 64)} du ${dateFr.format(input.invoice.date)}.`, lines: orderLines,
    })
    await markOrderedTx(tx, ctx, order.id, now)
    const created = await tx.purchaseOrderLine.findMany({ where: { purchaseOrderId: order.id }, orderBy: { position: "asc" }, select: { id: true, quantityMilli: true } })
    const receipt = await receiveGoodsTx(tx, ctx, order.id, {
      lines: created.map((l) => ({ orderLineId: l.id, quantityMilli: l.quantityMilli })), supplierInvoiceId: invoice.value.id,
      notes: `Réception à l'import de la facture ${input.invoice.number.trim().slice(0, 64)}.`, receivedAt: now,
    })
    return { orderId: order.id, orderNumber: order.number, receiptId: receipt.id, receiptNumber: receipt.number, supplierInvoiceId: invoice.value.id, supplierName: supplier.name, stockLines: orderLines.filter((l) => l.articleId).length }
  }, { timeout: 30_000, maxWait: 10_000 }))
  if (!committed.ok) return committed
  const c = committed.value

  // Hors transaction, comme toute réception : fiches des articles du catalogue suivis à l'unité, puis lignes « Matériel ».
  let equipmentCreated = await afterGoodsReceipt(db, ctx, c.receiptId)
  let equipmentFailed = 0
  for (const l of input.lines) {
    if (l.kind !== "equipment") continue
    const name = l.designation.trim().replace(/\s+/g, " ").slice(0, 160)
    const units = l.quantityMilli / 1000
    const notes = `Acheté chez ${c.supplierName}, facture ${input.invoice.number.trim().slice(0, 64)} du ${dateFr.format(input.invoice.date)} (commande ${c.orderNumber}), prix unitaire HT ${formatEuro(BigInt(l.unitPriceCents))}.`
    let made = 0
    try {
      for (const number of await nextEquipmentNumbers(db, ctx.companyId, eventShortCode(name), units)) {
        const r = await createEquipment(db, ctx, { number, name, category: "Matériel acheté", ownership: "OWNED", warehouseId: input.warehouseId, notes })
        if (r.ok) made++
      }
    } catch (err) {
      console.error("[achats] fiches Matériel non créées à l'import", err instanceof Error ? err.name : "erreur")
    }
    equipmentCreated += made
    equipmentFailed += units - made
  }
  return { ok: true, value: { orderId: c.orderId, orderNumber: c.orderNumber, receiptNumber: c.receiptNumber, supplierInvoiceId: c.supplierInvoiceId, stockLines: c.stockLines, equipmentCreated, equipmentFailed } }
}
