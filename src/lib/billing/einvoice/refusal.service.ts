/**
 * Lot PA6 — refus d'une facture fournisseur reçue par Super PDP : une fois la facture rejetée dans Planificator,
 * l'administrateur comptable peut envoyer au fournisseur le statut « refusée » (fr:210) avec un motif normalisé.
 * Jamais deux fois : le suivi de la facture sur la plateforme est relu avant l'envoi, et l'envoi est tracé dans le journal.
 */
import type { PrismaClient } from "@prisma/client"
import type { AccountingContext } from "@/lib/accounting/engine/posting"
import { declareRefused, getInvoiceEvents, type Fetch, type SuperPdpSession } from "./superpdp.client"
export { REFUSAL_REASONS, isRefusalCode, type RefusalCode } from "./refusal-reasons"
import { superPdpAccessToken } from "./superpdp-oauth"
import { isRefusalCode, type RefusalCode } from "./refusal-reasons"
import { NOT_CONNECTED_MESSAGE, platformMessage, transmissionAvailability } from "./transmission.service"

/** Identifiant Super PDP d'une pièce importée au lot PA3 (fichier `superpdp-<id>.pdf`), sinon null. */
export function receivedRemoteId(originalName: string | null | undefined): number | null {
  const m = /^superpdp-(\d{1,15})\.pdf$/.exec(originalName ?? "")
  return m ? Number(m[1]) : null
}

const historyDetail = (code: RefusalCode) => `Refus transmis au fournisseur par Super PDP — motif ${code}`

export type RefusalView = { state: "NONE" } | { state: "TO_SEND" } | { state: "SENT" }

/** Pour l'écran (aucun appel réseau) : bouton de refus à montrer ? */
export async function refusalView(db: PrismaClient, ctx: { companyId: string }, invoice: { id: string; status: string; cancelled: boolean; fileName: string | null }): Promise<RefusalView> {
  if (invoice.status !== "REJECTED" || invoice.cancelled || receivedRemoteId(invoice.fileName) === null) return { state: "NONE" }
  if ((await transmissionAvailability(db, ctx.companyId)) !== "CONNECTED") return { state: "NONE" }
  const sent = await db.historyLog.findFirst({ where: { companyId: ctx.companyId, entityType: "SupplierInvoice", entityId: invoice.id, detail: { startsWith: "Refus transmis au fournisseur par Super PDP" } }, select: { id: true } })
  return sent ? { state: "SENT" } : { state: "TO_SEND" }
}

export interface RefusalDeps { session?: () => Promise<SuperPdpSession>; fetch?: Fetch; env?: Record<string, string | undefined> }
export type RefusalResult = { ok: true; already: boolean } | { ok: false; error: string }

/** Envoie « refusée » pour une facture reçue par Super PDP et rejetée dans Planificator ; jamais deux fois. */
export async function refuseReceivedInvoice(db: PrismaClient, ctx: AccountingContext, supplierInvoiceId: string, reason: unknown, deps: RefusalDeps = {}): Promise<RefusalResult> {
  if (!isRefusalCode(reason)) return { ok: false, error: "Choisissez le motif du refus." }
  if (!deps.session && (await transmissionAvailability(db, ctx.companyId, deps.env)) !== "CONNECTED") return { ok: false, error: NOT_CONNECTED_MESSAGE }
  const s = await db.supplierInvoice.findFirst({ where: { id: supplierInvoiceId, companyId: ctx.companyId }, select: { id: true, status: true, validatedAt: true, file: { select: { originalName: true } } } })
  if (!s) return { ok: false, error: "Facture introuvable." }
  const remoteId = receivedRemoteId(s.file?.originalName)
  if (remoteId === null) return { ok: false, error: "Cette facture n'a pas été reçue par la plateforme Super PDP." }
  if (s.status !== "REJECTED" || s.validatedAt) return { ok: false, error: "Rejetez d'abord la facture dans Planificator (une facture validée puis annulée ne se refuse pas)." }
  try {
    const session = deps.session ? await deps.session() : await superPdpAccessToken(db, ctx.companyId, { env: deps.env })
    const remote = await getInvoiceEvents(session, remoteId, deps.fetch)
    if (remote.events.some((e) => e.statusCode === "fr:210")) return { ok: true, already: true }
    await declareRefused(session, remoteId, reason, deps.fetch)
    await db.historyLog.create({ data: { companyId: ctx.companyId, actorId: ctx.userId, action: "STATUS_CHANGED", entityType: "SupplierInvoice", entityId: s.id, detail: historyDetail(reason) } })
    console.info("[facture-electronique] refus=transmis")
    return { ok: true, already: false }
  } catch (e) {
    console.error("[facture-electronique] refus en echec", e instanceof Error ? e.message : "erreur")
    return { ok: false, error: platformMessage(e) }
  }
}
