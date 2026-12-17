"use server"
// Achats : import d'une facture fournisseur qui préremplit puis crée l'achat (commande, réception, stock, matériel).
// Double garde : ADMIN du module stock et achats ET administrateur comptable (la facture est enregistrée en attente dans
// la comptabilité). Le companyId vient toujours de la session ; schémas zod stricts ; aucun détail technique renvoyé.
import { revalidatePath } from "next/cache"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { requireAccountingAdmin } from "@/lib/accounting/access/accounting-access"
import { AccountingAccessError } from "@/lib/accounting/access/accounting-access.core"
import type { OcrExtraction } from "@/lib/accounting/c5/ocr-provider"
import { extractSupplierInvoice, storeSupplierFile } from "@/lib/accounting/c5/supplier-invoice.service"
import { EVENT_STOCK_ARTICLES } from "@/lib/equipment/event-catalog"
import { MoneyError, parseEuroInputToCents } from "@/lib/billing/money"
import { readReceivedEInvoice } from "@/lib/billing/einvoice/facturx-read"
import { StockAccessError, requireStockAdmin, type StockContext } from "@/lib/stock/access"
import { INVOICE_LINES_COMBINED_PROMPT, INVOICE_LINES_MAX_TOKENS, MAX_INVOICE_LINES, linesFromExtraction, suggestLineTarget } from "@/lib/stock/invoice-lines"
import { importPurchaseFromInvoice, type PurchaseImportLine } from "@/lib/stock/purchase-import.service"
import { parseQuantityToMilli } from "@/lib/stock/quantity"
import { ensureEventArticle } from "@/lib/stock/stock.service"
import { parseSupplierForm } from "@/lib/supplier-intake/input"

type Result<T = Record<never, never>> = ({ ok: true } & T) | { ok: false; error: string }
const ID = /^[A-Za-z0-9_-]{1,64}$/

/** Les deux habilitations sur la même société de session, sinon refus. */
async function guard(): Promise<StockContext> {
  const ctx = await requireStockAdmin()
  const accounting = await requireAccountingAdmin()
  if (accounting.companyId !== ctx.companyId) throw new StockAccessError("FORBIDDEN")
  return ctx
}
function refusal(error: unknown, scope: string): { ok: false; error: string } {
  if (error instanceof StockAccessError || error instanceof AccountingAccessError) return { ok: false, error: "Accès refusé." }
  console.error(`[achats] ${scope} en échec`, error instanceof Error ? error.name : "erreur")
  return { ok: false, error: "Erreur serveur, réessayez." }
}

export interface ImportedLine { designation: string; quantity: string; unitPrice: string; target: string }

const milliToInput = (m: number) => (m / 1000).toFixed(3).replace(/\.?0+$/, "").replace(".", ",")
const centsToInput = (c: number) => (c / 100).toFixed(2).replace(".", ",")

/** Enregistre le fichier, lit l'en-tête (extraction comptable existante) et les lignes : simples propositions à vérifier. */
export async function uploadPurchaseInvoiceAction(form: FormData): Promise<Result<{ fileId: string; extraction: Record<string, unknown> | null; extractionError: string | null; lines: ImportedLine[]; linesError: string | null }>> {
  const file = form.get("file")
  if (!(file instanceof File)) return { ok: false, error: "Fichier manquant." }
  if (file.size > 10 * 1024 * 1024) return { ok: false, error: "Fichier trop volumineux (10 Mo maximum)." }
  try {
    const ctx = await guard()
    const data = Buffer.from(await file.arrayBuffer())
    const stored = await storeSupplierFile(prisma, ctx, data, file.name || "facture")
    if (!stored.ok) return stored
    // Lot FX3 : facture électronique (PDF Factur-X / ZUGFeRD) ⇒ en-tête ET lignes repris du XML joint, sans lecture
    // automatique ni accord IA. Sans XML exploitable, parcours habituel ci-dessous.
    const isPdf = data.subarray(0, 5).toString("latin1") === "%PDF-"
    const received = isPdf ? await readReceivedEInvoice({ data: new Uint8Array(data), mime: "application/pdf" }) : null
    if (received) {
      console.info("[achats] lecture=xml-joint")
      const articles = await prisma.article.findMany({ where: { companyId: ctx.companyId, active: true }, take: 2000, select: { id: true, reference: true, designation: true } })
      const e = received.extraction
      const extraction = { ...e, source: "EINVOICE", totalHTCents: e.totalHTCents?.toString() ?? null, vatCents: e.vatCents?.toString() ?? null, totalTTCCents: e.totalTTCCents?.toString() ?? null, rawText: undefined }
      const lines = received.lines.map((l) => ({
        designation: l.designation, quantity: l.quantityMilli === null ? "" : milliToInput(l.quantityMilli), unitPrice: l.unitPriceCents === null ? "" : centsToInput(l.unitPriceCents),
        target: suggestLineTarget(l, articles),
      }))
      return { ok: true, fileId: stored.value.fileId, extraction, extractionError: null, lines, linesError: lines.length ? null : "La facture électronique ne détaille pas de lignes : saisissez-les." }
    }
    // Minimisation (AITD §5) : UN seul envoi de la facture à l'IA, en-tête et lignes lus dans la même réponse
    // (auparavant deux lectures en parallèle du même fichier). L'accord IA est vérifié par extractSupplierInvoice.
    const [ocr, articles] = await Promise.all([
      extractSupplierInvoice(prisma, ctx, stored.value.fileId, { extraPrompt: INVOICE_LINES_COMBINED_PROMPT, maxTokens: INVOICE_LINES_MAX_TOKENS }),
      prisma.article.findMany({ where: { companyId: ctx.companyId, active: true }, take: 2000, select: { id: true, reference: true, designation: true } }),
    ])
    const read = linesFromExtraction(ocr)
    const extraction = ocr.ok ? { ...ocr.value, totalHTCents: ocr.value.totalHTCents?.toString() ?? null, vatCents: ocr.value.vatCents?.toString() ?? null, totalTTCCents: ocr.value.totalTTCCents?.toString() ?? null, rawText: undefined, responseText: undefined } : null
    const lines = read.lines.map((l) => ({
      designation: l.designation, quantity: l.quantityMilli === null ? "" : milliToInput(l.quantityMilli), unitPrice: l.unitPriceCents === null ? "" : centsToInput(l.unitPriceCents),
      target: suggestLineTarget(l, articles),
    }))
    return { ok: true, fileId: stored.value.fileId, extraction, extractionError: ocr.ok ? null : ocr.error, lines, linesError: read.error }
  } catch (error) { return refusal(error, "import de facture") }
}

const confirmSchema = z.object({
  invoice: z.unknown(),
  warehouseId: z.string().regex(ID),
  worksiteId: z.union([z.string().regex(ID), z.literal("")]).optional(),
  lines: z.array(z.object({ designation: z.string().trim().max(500), quantity: z.string().trim().max(20), unitPrice: z.string().trim().max(20), target: z.string().trim().max(80) }).strict()).max(MAX_INVOICE_LINES),
}).strict()

/** Crée la facture fournisseur (en attente), l'achat, la réception et le stock ; puis les fiches Matériel. */
export async function confirmPurchaseImportAction(raw: unknown): Promise<Result<{ orderId: string; orderNumber: string; supplierInvoiceId: string; stockLines: number; equipmentCreated: number; equipmentFailed: number }>> {
  const p = confirmSchema.safeParse(raw)
  if (!p.success) return { ok: false, error: "Saisie invalide." }
  const form = parseSupplierForm(p.data.invoice)
  if (!form.ok) return form
  try {
    const ctx = await guard()
    const lines: PurchaseImportLine[] = []
    for (const [i, l] of p.data.lines.entries()) {
      if (!l.designation && !l.quantity && !l.unitPrice) continue
      const n = i + 1
      const quantityMilli = parseQuantityToMilli(l.quantity)
      if (quantityMilli === null) return { ok: false, error: `Quantité invalide (ligne ${n}).` }
      let unitPriceCents: number
      try { unitPriceCents = Number(parseEuroInputToCents(l.unitPrice)) } catch (e) { if (e instanceof MoneyError) return { ok: false, error: `Prix unitaire invalide (ligne ${n}).` }; throw e }
      const base = { designation: l.designation, quantityMilli, unitPriceCents }
      if (l.target === "" || l.target === "none") lines.push({ ...base, kind: "none" })
      else if (l.target === "new") lines.push({ ...base, kind: "new" })
      else if (l.target === "equipment") lines.push({ ...base, kind: "equipment" })
      else if (l.target.startsWith("evt:")) {
        const item = EVENT_STOCK_ARTICLES.find((a) => a.reference === l.target.slice(4))
        if (!item) return { ok: false, error: `Article inconnu (ligne ${n}).` }
        lines.push({ ...base, kind: "article", articleId: await ensureEventArticle(prisma, ctx, item) })
      } else if (ID.test(l.target)) lines.push({ ...base, kind: "article", articleId: l.target })
      else return { ok: false, error: `Destination invalide (ligne ${n}).` }
    }
    const o = form.value.ocr
    const big = (v: string | null | undefined) => (v === null || v === undefined ? null : BigInt(v))
    const ocr: OcrExtraction | null = o ? {
      supplier: o.supplier ?? null, siret: o.siret ?? null, invoiceNumber: o.invoiceNumber ?? null, date: o.date ?? null,
      totalHTCents: big(o.totalHTCents), vatCents: big(o.vatCents), totalTTCCents: big(o.totalTTCCents),
      vatRateBp: o.vatRateBp ?? null, category: o.category ?? null, confidence: o.confidence ?? {}, amountsAdjusted: o.amountsAdjusted === true, rawText: "", estimated: o.estimated ?? [],
    } : null
    const r = await importPurchaseFromInvoice(prisma, ctx, { invoice: form.value.input, fileId: form.value.fileId, ocr, warehouseId: p.data.warehouseId, worksiteId: p.data.worksiteId || null, lines })
    if (!r.ok) return r
    revalidatePath("/achats", "layout"); revalidatePath("/stock", "layout"); revalidatePath("/materiel", "layout"); revalidatePath("/comptabilite", "layout"); revalidatePath("/factures-fournisseurs", "layout")
    const v = r.value
    return { ok: true, orderId: v.orderId, orderNumber: v.orderNumber, supplierInvoiceId: v.supplierInvoiceId, stockLines: v.stockLines, equipmentCreated: v.equipmentCreated, equipmentFailed: v.equipmentFailed }
  } catch (error) { return refusal(error, "création de l'achat importé") }
}
