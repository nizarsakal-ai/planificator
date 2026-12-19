/**
 * Lots PA1-PA2 — transmission d'une facture émise par la plateforme agréée Super PDP, avec le compte Super PDP
 * de LA société (connexion OAuth propre à chaque société), et lecture de son suivi.
 * Sans table nouvelle : la facture déposée porte l'identifiant Planificator (`external_id`), ce qui sert
 * à la retrouver, à afficher son statut et à refuser un second dépôt de la même pièce.
 */
import type { Prisma, PrismaClient } from "@prisma/client"
import { decimalToCents } from "@/lib/billing/money"
import { buildFacturXPdf } from "./facturx-document"
import { buyerSiren } from "./facturx.service"
import { currentState, type TransmissionEvent, type TransmissionState } from "./superpdp.core"
import { declareCollected, findOutgoing, getInvoiceEvents, lookupDirectory, sendFacturX, SuperPdpError, type Fetch, type SuperPdpSession } from "./superpdp.client"
import { findSuperPdpConnection, isConnected, readSuperPdpAppConfig, superPdpAccessToken, SuperPdpNotConnectedError, SuperPdpOAuthError } from "./superpdp-oauth"

export type TransmissionAvailability = "UNAVAILABLE" | "NOT_CONNECTED" | "CONNECTED"

export type TransmissionView =
  | { state: "DISABLED" }
  | { state: "NOT_CONNECTED" }
  | { state: "NOT_SENT"; directory: DirectoryState }
  | { state: "SENT"; remoteId: number; status: TransmissionState | null; collection: CollectionState }
  | { state: "UNAVAILABLE"; message: string }

/**
 * Lot PA10 — client dans l'annuaire national de la facturation électronique (vérifié avant la transmission) :
 * LISTED adresse active ; NOT_LISTED pas d'adresse active (la plateforme ne pourra pas lui remettre la facture) ;
 * NO_SIREN SIREN du client absent ; UNKNOWN annuaire illisible pour le moment (la transmission reste possible).
 */
export type DirectoryState = "LISTED" | "NOT_LISTED" | "NO_SIREN" | "UNKNOWN"

/**
 * Lot PA4 — statut « encaissée » (fr:212) : DONE déjà envoyé ; TO_DECLARE facture payée en totalité par des paiements ;
 * MANUAL payée en partie par avoir (montant à déclarer à la main dans l'espace Super PDP) ; NONE pas encore payée.
 * Lot PA14 — les factures d'acompte (type 386) aussi : payée en totalité, le statut sans montant vaut leur total.
 * Les avoirs ne se déclarent pas « encaissés ».
 */
export type CollectionState = "NONE" | "TO_DECLARE" | "DONE" | "MANUAL"

export type TransmitResult =
  | { ok: true; remoteId: number; status: TransmissionState | null }
  | { ok: false; error: string }

/** Dépendances injectables (tests) : session Super PDP fournie directement, ou fetch simulé. */
export interface Deps { session?: () => Promise<SuperPdpSession>; fetch?: Fetch; env?: Record<string, string | undefined> }

export const NOT_CONNECTED_MESSAGE = "Compte Super PDP non connecté (ou autorisation expirée) : connectez-le dans Paramètres de facturation."

export function platformMessage(e: unknown): string {
  if (e instanceof SuperPdpNotConnectedError) return NOT_CONNECTED_MESSAGE
  if (e instanceof SuperPdpOAuthError) return e.code === "AUTH" ? NOT_CONNECTED_MESSAGE : "Super PDP ne répond pas pour le moment. Réessayez dans quelques minutes."
  if (e instanceof SuperPdpError) {
    if (e.code === "AUTH") return "Super PDP a refusé l'accès : reconnectez votre compte dans Paramètres de facturation."
    if (e.code === "NETWORK") return "Super PDP ne répond pas pour le moment. Réessayez dans quelques minutes."
    if (e.code === "REJECTED") return `Facture refusée par Super PDP${e.detail ? ` : ${e.detail}` : "."}`
    return "Super PDP a renvoyé une erreur. Réessayez plus tard."
  }
  return "Erreur lors de l'échange avec Super PDP."
}

/** Pour l'écran : application Planificator déclarée ? société connectée ? (aucun appel réseau) */
export async function transmissionAvailability(db: PrismaClient, companyId: string, env: Record<string, string | undefined> = process.env): Promise<TransmissionAvailability> {
  if (!readSuperPdpAppConfig(env)) return "UNAVAILABLE"
  return isConnected(await findSuperPdpConnection(db, companyId)) ? "CONNECTED" : "NOT_CONNECTED"
}

const sessionFor = (db: PrismaClient, companyId: string, deps: Deps) => (deps.session ? deps.session() : superPdpAccessToken(db, companyId, { env: deps.env }))

/** Suivi de la facture sur la plateforme (lecture seule). */
export async function getTransmission(db: PrismaClient, companyId: string, invoiceId: string, deps: Deps = {}): Promise<TransmissionView> {
  const inv = await db.invoice.findFirst({ where: { id: invoiceId, companyId }, select: { id: true, status: true, kind: true, totalTTC: true } })
  if (!inv || inv.status === "DRAFT") return { state: "DISABLED" }
  if (!deps.session) {
    const availability = await transmissionAvailability(db, companyId, deps.env)
    if (availability === "UNAVAILABLE") return { state: "DISABLED" }
    if (availability === "NOT_CONNECTED") return { state: "NOT_CONNECTED" }
  }
  try {
    const s = await sessionFor(db, companyId, deps)
    const found = await findOutgoing(s, inv.id, deps.fetch)
    if (!found) return { state: "NOT_SENT", directory: await directoryState(db, companyId, inv.id, s, deps.fetch) }
    const full = found.events.length ? found : await getInvoiceEvents(s, found.id, deps.fetch)
    return { state: "SENT", remoteId: found.id, status: currentState(full.events), collection: await collectionState(db, companyId, inv, full.events) }
  } catch (e) {
    if (e instanceof SuperPdpNotConnectedError) return { state: "NOT_CONNECTED" }
    console.error("[facture-electronique] suivi indisponible", e instanceof Error ? e.message : "erreur")
    return { state: "UNAVAILABLE", message: platformMessage(e) }
  }
}

async function directoryState(db: PrismaClient, companyId: string, invoiceId: string, s: SuperPdpSession, f?: Fetch): Promise<DirectoryState> {
  try {
    const siren = await buyerSiren(db, companyId, invoiceId)
    if (!siren) return "NO_SIREN"
    return (await lookupDirectory(s, siren, f)).active ? "LISTED" : "NOT_LISTED"
  } catch (e) {
    console.error("[facture-electronique] annuaire illisible", e instanceof Error ? e.message : "erreur")
    return "UNKNOWN"
  }
}

/** Dépose la facture (PDF Factur-X) sur la plateforme ; une pièce déjà déposée n'est jamais renvoyée. */
export async function transmitInvoice(db: PrismaClient, companyId: string, invoiceId: string, deps: Deps = {}): Promise<TransmitResult> {
  if (!deps.session && (await transmissionAvailability(db, companyId, deps.env)) !== "CONNECTED") return { ok: false, error: NOT_CONNECTED_MESSAGE }
  const built = await buildFacturXPdf(db, companyId, invoiceId)
  if (built.status === "NOT_FOUND") return { ok: false, error: "Facture introuvable." }
  if (built.status === "DRAFT") return { ok: false, error: "Émettez la facture avant de la transmettre." }
  if (built.status === "INCOMPLETE") return { ok: false, error: `Facture électronique impossible : ${built.issues.map((i) => i.message).join(" ; ")}.` }
  try {
    const s = await sessionFor(db, companyId, deps)
    const existing = await findOutgoing(s, invoiceId, deps.fetch)
    if (existing) return { ok: false, error: `La facture ${built.number} est déjà déposée sur Super PDP.` }
    const sent = await sendFacturX(s, built.pdf, invoiceId, deps.fetch)
    console.info("[facture-electronique] transmission=deposee")
    return { ok: true, remoteId: sent.id, status: currentState(sent.events) }
  } catch (e) {
    console.error("[facture-electronique] transmission en échec", e instanceof Error ? e.message : "erreur")
    return { ok: false, error: platformMessage(e) }
  }
}

// ─── Lot PA4 — statut « encaissée » ───

/** Lot PA14 — factures dont l'encaissement se déclare : factures et factures d'acompte (pas les avoirs). */
export const COLLECTIBLE_KINDS: readonly string[] = ["INVOICE", "DEPOSIT"]

type CollectionInvoice = { id: string; status: string; kind: string; totalTTC: Prisma.Decimal }

/** État de la déclaration d'encaissement (lecture seule). */
export async function collectionState(db: PrismaClient, companyId: string, inv: CollectionInvoice, events: TransmissionEvent[]): Promise<CollectionState> {
  if (events.some((e) => e.statusCode === "fr:212")) return "DONE"
  if (inv.status !== "PAID" || !COLLECTIBLE_KINDS.includes(inv.kind)) return "NONE"
  const agg = await db.invoicePayment.aggregate({ where: { companyId, invoiceId: inv.id }, _sum: { amountCents: true } })
  return (agg._sum.amountCents ?? BigInt(0)) === decimalToCents(inv.totalTTC) ? "TO_DECLARE" : "MANUAL"
}

export type CollectResult = { ok: true; already: boolean } | { ok: false; error: string }

/** Envoie « encaissée » pour une facture déposée et payée en totalité ; jamais deux fois. */
export async function declareInvoiceCollected(db: PrismaClient, companyId: string, invoiceId: string, deps: Deps = {}): Promise<CollectResult> {
  if (!deps.session && (await transmissionAvailability(db, companyId, deps.env)) !== "CONNECTED") return { ok: false, error: NOT_CONNECTED_MESSAGE }
  const inv = await db.invoice.findFirst({ where: { id: invoiceId, companyId }, select: { id: true, status: true, kind: true, totalTTC: true } })
  if (!inv) return { ok: false, error: "Facture introuvable." }
  if (!COLLECTIBLE_KINDS.includes(inv.kind)) return { ok: false, error: "Un avoir ne se déclare pas encaissé." }
  if (inv.status !== "PAID") return { ok: false, error: "La facture n'est pas encore payée en totalité." }
  try {
    const s = await sessionFor(db, companyId, deps)
    const found = await findOutgoing(s, inv.id, deps.fetch)
    if (!found) return { ok: false, error: "Cette facture n'a pas été transmise par la plateforme." }
    const full = found.events.length ? found : await getInvoiceEvents(s, found.id, deps.fetch)
    const state = await collectionState(db, companyId, inv, full.events)
    if (state === "DONE") return { ok: true, already: true }
    if (state === "MANUAL") return { ok: false, error: "Facture soldée en partie par avoir : déclarez le montant encaissé dans votre espace Super PDP." }
    if (state !== "TO_DECLARE") return { ok: false, error: "La facture n'est pas encore payée en totalité." }
    await declareCollected(s, found.id, deps.fetch)
    console.info("[facture-electronique] encaissement=declare")
    return { ok: true, already: false }
  } catch (e) {
    console.error("[facture-electronique] encaissement en échec", e instanceof Error ? e.message : "erreur")
    return { ok: false, error: platformMessage(e) }
  }
}

/** Après un paiement qui solde la facture : déclaration automatique si la société est connectée (au mieux, jamais bloquant). */
export async function declareCollectedAfterPayment(db: PrismaClient, companyId: string, invoiceId: string, deps: Deps = {}): Promise<void> {
  try {
    if (!deps.session && (await transmissionAvailability(db, companyId, deps.env)) !== "CONNECTED") return
    const r = await declareInvoiceCollected(db, companyId, invoiceId, deps)
    if (!r.ok) console.info("[facture-electronique] encaissement=non-declare")
  } catch (e) {
    console.error("[facture-electronique] encaissement automatique en échec", e instanceof Error ? e.name : "erreur")
  }
}
