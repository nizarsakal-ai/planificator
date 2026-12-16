/**
 * Lot PA8 — litige sur une facture fournisseur reçue par Super PDP : tant qu'elle est « à valider » dans Planificator,
 * l'administrateur comptable peut signaler au fournisseur un écart (prix, quantité, livraison…) par le statut
 * « en litige » (fr:207), avec un motif normalisé. La facture reste à valider : une fois l'écart réglé, elle est
 * validée (« approuvée », lot PA7) ou rejetée puis refusée (lot PA6).
 * Une seule fois : le suivi de la facture sur la plateforme est relu avant l'envoi, et l'envoi est tracé dans le journal.
 */
import type { PrismaClient } from "@prisma/client"
import type { AccountingContext } from "@/lib/accounting/engine/posting"
import { declareDisputed, getInvoiceEvents, type Fetch, type SuperPdpSession } from "./superpdp.client"
import { superPdpAccessToken } from "./superpdp-oauth"
import { DISPUTE_REASONS, isDisputeCode, type DisputeCode } from "./refusal-reasons"
import { receivedRemoteId } from "./refusal.service"
import { NOT_CONNECTED_MESSAGE, platformMessage, transmissionAvailability } from "./transmission.service"

export { DISPUTE_REASONS, isDisputeCode, type DisputeCode }

const DETAIL_PREFIX = "Litige signalé au fournisseur par Super PDP"
const historyDetail = (code: DisputeCode) => `${DETAIL_PREFIX} — motif ${code}`

export type DisputeView = { state: "NONE" } | { state: "TO_SEND" } | { state: "SENT"; reason: string | null }

/** Pour l'écran (aucun appel réseau) : bouton « Signaler un litige » à montrer ? */
export async function disputeView(db: PrismaClient, ctx: { companyId: string }, invoice: { id: string; status: string; fileName: string | null }): Promise<DisputeView> {
  if (invoice.status !== "PENDING" || receivedRemoteId(invoice.fileName) === null) return { state: "NONE" }
  if ((await transmissionAvailability(db, ctx.companyId)) !== "CONNECTED") return { state: "NONE" }
  const sent = await db.historyLog.findFirst({ where: { companyId: ctx.companyId, entityType: "SupplierInvoice", entityId: invoice.id, detail: { startsWith: DETAIL_PREFIX } }, select: { detail: true } })
  if (!sent) return { state: "TO_SEND" }
  const code = /motif ([A-Z_]+)$/.exec(sent.detail ?? "")?.[1]
  return { state: "SENT", reason: DISPUTE_REASONS.find((r) => r.code === code)?.label ?? null }
}

export interface DisputeDeps { session?: () => Promise<SuperPdpSession>; fetch?: Fetch; env?: Record<string, string | undefined> }
export type DisputeResult = { ok: true; already: boolean } | { ok: false; error: string }

/** Envoie « en litige » pour une facture reçue par Super PDP et encore à valider ; une seule fois. */
export async function disputeReceivedInvoice(db: PrismaClient, ctx: AccountingContext, supplierInvoiceId: string, reason: unknown, deps: DisputeDeps = {}): Promise<DisputeResult> {
  if (!isDisputeCode(reason)) return { ok: false, error: "Choisissez le motif du litige." }
  if (!deps.session && (await transmissionAvailability(db, ctx.companyId, deps.env)) !== "CONNECTED") return { ok: false, error: NOT_CONNECTED_MESSAGE }
  const s = await db.supplierInvoice.findFirst({ where: { id: supplierInvoiceId, companyId: ctx.companyId }, select: { id: true, status: true, file: { select: { originalName: true } } } })
  if (!s) return { ok: false, error: "Facture introuvable." }
  const remoteId = receivedRemoteId(s.file?.originalName)
  if (remoteId === null) return { ok: false, error: "Cette facture n'a pas été reçue par la plateforme Super PDP." }
  if (s.status !== "PENDING") return { ok: false, error: "Un litige ne se signale que sur une facture encore à valider." }
  try {
    const session = deps.session ? await deps.session() : await superPdpAccessToken(db, ctx.companyId, { env: deps.env })
    const remote = await getInvoiceEvents(session, remoteId, deps.fetch)
    if (remote.events.some((e) => e.statusCode === "fr:210")) return { ok: false, error: "Cette facture a déjà été refusée auprès du fournisseur." }
    if (remote.events.some((e) => e.statusCode === "fr:207")) return { ok: true, already: true }
    await declareDisputed(session, remoteId, reason, deps.fetch)
    await db.historyLog.create({ data: { companyId: ctx.companyId, actorId: ctx.userId, action: "STATUS_CHANGED", entityType: "SupplierInvoice", entityId: s.id, detail: historyDetail(reason) } })
    console.info("[facture-electronique] litige=transmis")
    return { ok: true, already: false }
  } catch (e) {
    console.error("[facture-electronique] litige en echec", e instanceof Error ? e.message : "erreur")
    return { ok: false, error: platformMessage(e) }
  }
}
