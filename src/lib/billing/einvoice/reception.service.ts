/**
 * Lot PA3 — réception des factures fournisseurs par la plateforme agréée Super PDP, avec le compte Super PDP de LA société.
 * Chaque facture reçue est téléchargée au format Factur-X, lue par le lecteur du lot FX2 (XML joint, aucun envoi à la lecture
 * automatique) et enregistrée « À valider » dans les factures fournisseurs : la validation comptable reste humaine.
 * Sans table nouvelle : le fichier stocké porte le nom `superpdp-<id>.pdf`, ce qui empêche un second import de la même pièce
 * (en plus de l'empreinte du fichier déjà unique par société).
 */
import type { PrismaClient } from "@prisma/client"
import type { AccountingContext } from "@/lib/accounting/engine/posting"
import type { LifecycleResult } from "@/lib/billing/quotes/quote-lifecycle.core"
import type { OcrExtraction } from "@/lib/accounting/c5/ocr-provider"
import { createSupplierInvoice, storeSupplierFile, SUPPLIER_ERRORS, type SupplierInvoiceInput, type UploadResult } from "@/lib/accounting/c5/supplier-invoice.service"
import { withLifecycleAbort } from "@/lib/billing/lifecycle-abort"
import { readReceivedEInvoice } from "./facturx-read"
import { downloadFacturX, listIncoming, type Fetch, type IncomingInvoice, type SuperPdpSession } from "./superpdp.client"
import { superPdpAccessToken } from "./superpdp-oauth"
import { NOT_CONNECTED_MESSAGE, platformMessage, transmissionAvailability } from "./transmission.service"

/** Au plus autant de factures importées par clic (le reste au clic suivant), pour rester sous le délai d'une requête. */
export const MAX_IMPORT_PER_RUN = 20

export const incomingFileName = (remoteId: number) => `superpdp-${remoteId}.pdf`

/** Factures reçues pas encore importées, les plus anciennes d'abord, plafonnées. */
export function planImport(incoming: IncomingInvoice[], knownNames: ReadonlySet<string>, max = MAX_IMPORT_PER_RUN): { todo: IncomingInvoice[]; remaining: number } {
  const fresh = incoming.filter((i) => !knownNames.has(incomingFileName(i.id))).sort((a, b) => a.id - b.id)
  return { todo: fresh.slice(0, max), remaining: Math.max(0, fresh.length - max) }
}

/** Champs de la facture fournisseur tirés de la facture électronique ; null si un champ obligatoire manque. */
export function inputFromEInvoice(x: OcrExtraction, remoteId: number): SupplierInvoiceInput | null {
  if (!x.supplier?.trim() || !x.invoiceNumber?.trim() || !x.date || !/^\d{4}-\d{2}-\d{2}$/.test(x.date)) return null
  if (x.totalHTCents === null || x.vatCents === null || x.totalTTCCents === null) return null
  const siret = x.siret && /^\d{14}$/.test(x.siret) ? x.siret : null
  return {
    supplierName: x.supplier.trim(), siret, number: x.invoiceNumber.trim(), date: new Date(`${x.date}T00:00:00.000Z`), dueDate: null,
    totalHTCents: x.totalHTCents, vatCents: x.vatCents, totalTTCCents: x.totalTTCCents, vatRateBp: x.vatRateBp, category: x.category, expenseAccountId: null,
    notes: `Reçue par la plateforme agréée Super PDP (n° ${remoteId}).`,
  }
}

export interface ImportReport { imported: number; unreadable: number; failed: number; remaining: number; errors: string[] }
export type ImportResult = { ok: true; value: ImportReport } | { ok: false; error: string }

export interface ReceptionDeps {
  session?: () => Promise<SuperPdpSession>
  fetch?: Fetch
  env?: Record<string, string | undefined>
  knownNames?: (names: string[]) => Promise<Set<string>>
  store?: (data: Buffer, name: string) => Promise<LifecycleResult<UploadResult>>
  create?: (input: SupplierInvoiceInput, fileId: string, ocr: OcrExtraction) => Promise<LifecycleResult<{ id: string }>>
}

/** Récupère les factures reçues sur Super PDP et les enregistre « À valider ». */
export async function importReceivedInvoices(db: PrismaClient, ctx: AccountingContext, deps: ReceptionDeps = {}): Promise<ImportResult> {
  if (!deps.session && (await transmissionAvailability(db, ctx.companyId, deps.env)) !== "CONNECTED") return { ok: false, error: NOT_CONNECTED_MESSAGE }
  const knownNames = deps.knownNames ?? (async (names: string[]) => new Set((await db.supplierInvoiceFile.findMany({ where: { companyId: ctx.companyId, originalName: { in: names } }, select: { originalName: true } })).map((f) => f.originalName)))
  const store = deps.store ?? ((data: Buffer, name: string) => storeSupplierFile(db, ctx, data, name))
  const create = deps.create ?? ((input: SupplierInvoiceInput, fileId: string, ocr: OcrExtraction) => withLifecycleAbort(() => db.$transaction((tx) => createSupplierInvoice(tx, ctx, input, { fileId, ocr }))))

  let session: SuperPdpSession
  let incoming: IncomingInvoice[]
  try {
    session = deps.session ? await deps.session() : await superPdpAccessToken(db, ctx.companyId, { env: deps.env })
    incoming = await listIncoming(session, 100, deps.fetch)
  } catch (e) {
    console.error("[facture-electronique] reception indisponible", e instanceof Error ? e.message : "erreur")
    return { ok: false, error: platformMessage(e) }
  }

  const { todo, remaining } = planImport(incoming, await knownNames(incoming.map((i) => incomingFileName(i.id))))
  const report: ImportReport = { imported: 0, unreadable: 0, failed: 0, remaining, errors: [] }
  for (const item of todo) {
    try {
      const pdf = await downloadFacturX(session, item.id, deps.fetch)
      const read = await readReceivedEInvoice({ data: pdf, mime: "application/pdf" })
      const input = read ? inputFromEInvoice(read.extraction, item.id) : null
      if (!read || !input) { report.unreadable++; continue }
      const stored = await store(Buffer.from(pdf), incomingFileName(item.id))
      if (!stored.ok && stored.error === SUPPLIER_ERRORS.duplicateFile) continue // pièce déjà déposée à la main
      if (!stored.ok) { report.failed++; report.errors.push(`Facture ${input.number} : ${stored.error}`); continue }
      const created = await create(input, stored.value.fileId, { ...read.extraction, source: "EINVOICE" })
      if (!created.ok) { report.failed++; report.errors.push(`Facture ${input.number} : ${created.error}`); continue }
      report.imported++
    } catch (e) {
      console.error("[facture-electronique] reception en echec", e instanceof Error ? e.message : "erreur")
      report.failed++; report.errors.push(platformMessage(e))
      if (e instanceof Error && /SUPERPDP_(AUTH|NETWORK)/.test(e.message)) break
    }
  }
  console.info(`[facture-electronique] reception importees=${report.imported} illisibles=${report.unreadable} echecs=${report.failed} restantes=${report.remaining}`)
  return { ok: true, value: { ...report, errors: report.errors.slice(0, 5) } }
}

/** Pour l'écran des factures fournisseurs : la société a-t-elle connecté son compte Super PDP ? (aucun appel réseau) */
export async function superPdpReceptionAvailable(db: PrismaClient, ctx: { companyId: string }): Promise<boolean> {
  return (await transmissionAvailability(db, ctx.companyId)) === "CONNECTED"
}

/** Message de fin pour l'écran. */
export function importSummary(r: ImportReport): string {
  const parts: string[] = []
  parts.push(r.imported === 0 ? "Aucune nouvelle facture reçue." : r.imported === 1 ? "1 facture reçue ajoutée « À valider »." : `${r.imported} factures reçues ajoutées « À valider ».`)
  if (r.unreadable) parts.push(`${r.unreadable} illisible${r.unreadable > 1 ? "s" : ""} : à récupérer dans votre espace Super PDP.`)
  if (r.failed) parts.push(`${r.failed} en échec${r.errors[0] ? ` (${r.errors[0]})` : ""}.`)
  if (r.remaining) parts.push(`${r.remaining} autre${r.remaining > 1 ? "s" : ""} au prochain clic.`)
  return parts.join(" ")
}
