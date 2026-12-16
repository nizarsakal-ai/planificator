/**
 * Lot PA7 — statuts de l'acheteur sur une facture fournisseur reçue par Super PDP :
 * « approuvée » (fr:205) une fois la facture validée dans Planificator, puis « paiement transmis » (fr:211)
 * une fois qu'elle est marquée payée. Envoi au mieux : jamais bloquant, jamais deux fois (le suivi de la facture
 * sur la plateforme est relu avant l'envoi), chaque envoi est tracé dans le journal.
 */
import type { PrismaClient } from "@prisma/client"
import { declareBuyerStatus, getInvoiceEvents, type BuyerStatusCode, type Fetch, type SuperPdpSession } from "./superpdp.client"
import { superPdpAccessToken } from "./superpdp-oauth"
import { receivedRemoteId } from "./refusal.service"
import { NOT_CONNECTED_MESSAGE, platformMessage, transmissionAvailability } from "./transmission.service"

export const BUYER_STATUS_LABELS: Record<BuyerStatusCode, string> = {
  "fr:205": "Approbation transmise au fournisseur par Super PDP",
  "fr:211": "Paiement transmis au fournisseur par Super PDP",
}

/** Factures validées ou payées depuis au plus autant de jours, examinées par le passage du matin. */
export const BUYER_STATUS_WINDOW_DAYS = 14
/** Au plus autant de factures examinées par société et par passage. */
export const MAX_BUYER_STATUS_PER_RUN = 20

/** Statuts que la facture devrait porter, dans l'ordre d'envoi. */
export function wantedBuyerStatuses(s: { status: string; paidAt: Date | null }): BuyerStatusCode[] {
  if (s.status !== "VALIDATED") return []
  return s.paidAt ? ["fr:205", "fr:211"] : ["fr:205"]
}

export interface BuyerStatusDeps { session?: () => Promise<SuperPdpSession>; fetch?: Fetch; env?: Record<string, string | undefined> }
export type BuyerStatusResult = { ok: true; sent: BuyerStatusCode[] } | { ok: false; error: string }

/** Envoie les statuts manquants (approuvée, paiement transmis) d'une facture reçue par Super PDP. */
export async function syncBuyerStatuses(db: PrismaClient, ctx: { companyId: string; userId: string }, supplierInvoiceId: string, deps: BuyerStatusDeps = {}): Promise<BuyerStatusResult> {
  const s = await db.supplierInvoice.findFirst({ where: { id: supplierInvoiceId, companyId: ctx.companyId }, select: { id: true, status: true, paidAt: true, file: { select: { originalName: true } } } })
  if (!s) return { ok: false, error: "Facture introuvable." }
  const remoteId = receivedRemoteId(s.file?.originalName)
  const wanted = wantedBuyerStatuses(s)
  // Pièce déposée à la main, facture à valider, rejetée ou annulée : rien à envoyer.
  if (remoteId === null || wanted.length === 0) return { ok: true, sent: [] }
  if (!deps.session && (await transmissionAvailability(db, ctx.companyId, deps.env)) !== "CONNECTED") return { ok: false, error: NOT_CONNECTED_MESSAGE }
  const sent: BuyerStatusCode[] = []
  try {
    const session = deps.session ? await deps.session() : await superPdpAccessToken(db, ctx.companyId, { env: deps.env })
    const remote = await getInvoiceEvents(session, remoteId, deps.fetch)
    // Une facture refusée sur la plateforme (fr:210) n'est jamais ensuite déclarée approuvée.
    if (remote.events.some((e) => e.statusCode === "fr:210")) return { ok: true, sent }
    for (const code of wanted) {
      if (remote.events.some((e) => e.statusCode === code)) continue
      await declareBuyerStatus(session, remoteId, code, deps.fetch)
      await db.historyLog.create({ data: { companyId: ctx.companyId, actorId: ctx.userId, action: "STATUS_CHANGED", entityType: "SupplierInvoice", entityId: s.id, detail: BUYER_STATUS_LABELS[code] } })
      sent.push(code)
    }
    if (sent.length) console.info(`[facture-electronique] statuts-acheteur=${sent.join(",")}`)
    return { ok: true, sent }
  } catch (e) {
    console.error("[facture-electronique] statut acheteur en echec", e instanceof Error ? e.message : "erreur")
    return { ok: false, error: platformMessage(e) }
  }
}

/** Factures reçues par Super PDP, validées ou payées récemment : à examiner par le passage du matin. */
export async function recentBuyerStatusCandidates(db: PrismaClient, companyId: string, now: Date): Promise<string[]> {
  const since = new Date(now.getTime() - BUYER_STATUS_WINDOW_DAYS * 86_400_000)
  const rows = await db.supplierInvoice.findMany({
    where: { companyId, status: "VALIDATED", file: { originalName: { startsWith: "superpdp-" } }, OR: [{ validatedAt: { gte: since } }, { paidAt: { gte: since } }] },
    orderBy: { validatedAt: "desc" }, take: MAX_BUYER_STATUS_PER_RUN, select: { id: true },
  })
  return rows.map((r) => r.id)
}

/** Pour l'écran (aucun appel réseau) : statuts déjà transmis au fournisseur, d'après le journal. */
export async function buyerStatusView(db: PrismaClient, ctx: { companyId: string }, invoice: { id: string; status: string; fileName: string | null }): Promise<{ show: false } | { show: true; sent: string[] }> {
  if (invoice.status !== "VALIDATED" || receivedRemoteId(invoice.fileName) === null) return { show: false }
  if ((await transmissionAvailability(db, ctx.companyId)) !== "CONNECTED") return { show: false }
  const logs = await db.historyLog.findMany({ where: { companyId: ctx.companyId, entityType: "SupplierInvoice", entityId: invoice.id, detail: { in: Object.values(BUYER_STATUS_LABELS) } }, orderBy: { createdAt: "asc" }, select: { detail: true } })
  return { show: true, sent: logs.map((l) => l.detail ?? "") }
}
