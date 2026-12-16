/**
 * Lots PA1-PA2 — transmission d'une facture émise par la plateforme agréée Super PDP, avec le compte Super PDP
 * de LA société (connexion OAuth propre à chaque société), et lecture de son suivi.
 * Sans table nouvelle : la facture déposée porte l'identifiant Planificator (`external_id`), ce qui sert
 * à la retrouver, à afficher son statut et à refuser un second dépôt de la même pièce.
 */
import type { PrismaClient } from "@prisma/client"
import { buildFacturXPdf } from "./facturx-document"
import { currentState, type TransmissionState } from "./superpdp.core"
import { findOutgoing, getInvoiceEvents, sendFacturX, SuperPdpError, type Fetch, type SuperPdpSession } from "./superpdp.client"
import { findSuperPdpConnection, isConnected, readSuperPdpAppConfig, superPdpAccessToken, SuperPdpNotConnectedError, SuperPdpOAuthError } from "./superpdp-oauth"

export type TransmissionAvailability = "UNAVAILABLE" | "NOT_CONNECTED" | "CONNECTED"

export type TransmissionView =
  | { state: "DISABLED" }
  | { state: "NOT_CONNECTED" }
  | { state: "NOT_SENT" }
  | { state: "SENT"; remoteId: number; status: TransmissionState | null }
  | { state: "UNAVAILABLE"; message: string }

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
  const inv = await db.invoice.findFirst({ where: { id: invoiceId, companyId }, select: { id: true, status: true } })
  if (!inv || inv.status === "DRAFT") return { state: "DISABLED" }
  if (!deps.session) {
    const availability = await transmissionAvailability(db, companyId, deps.env)
    if (availability === "UNAVAILABLE") return { state: "DISABLED" }
    if (availability === "NOT_CONNECTED") return { state: "NOT_CONNECTED" }
  }
  try {
    const s = await sessionFor(db, companyId, deps)
    const found = await findOutgoing(s, inv.id, deps.fetch)
    if (!found) return { state: "NOT_SENT" }
    const full = found.events.length ? found : await getInvoiceEvents(s, found.id, deps.fetch)
    return { state: "SENT", remoteId: found.id, status: currentState(full.events) }
  } catch (e) {
    if (e instanceof SuperPdpNotConnectedError) return { state: "NOT_CONNECTED" }
    console.error("[facture-electronique] suivi indisponible", e instanceof Error ? e.message : "erreur")
    return { state: "UNAVAILABLE", message: platformMessage(e) }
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
