/**
 * Lot PA1 — transmission d'une facture émise à la plateforme agréée Super PDP et lecture de son suivi.
 * Sans table nouvelle : la facture déposée porte l'identifiant Planificator (`external_id`), ce qui sert
 * à la retrouver, à afficher son statut et à refuser un second dépôt de la même pièce.
 */
import type { PrismaClient } from "@prisma/client"
import { buildFacturXPdf } from "./facturx-document"
import { currentState, superPdpConfig, transmissionEnabledFor, type SuperPdpConfig, type TransmissionState } from "./superpdp.core"
import { findOutgoing, getInvoiceEvents, sendFacturX, SuperPdpError, type Fetch } from "./superpdp.client"

export type TransmissionView =
  | { state: "DISABLED" }
  | { state: "NOT_SENT" }
  | { state: "SENT"; remoteId: number; status: TransmissionState | null }
  | { state: "UNAVAILABLE"; message: string }

export type TransmitResult =
  | { ok: true; remoteId: number; status: TransmissionState | null }
  | { ok: false; error: string }

interface Deps { config?: SuperPdpConfig | null; fetch?: Fetch }
const configOf = (deps: Deps) => (deps.config !== undefined ? deps.config : superPdpConfig(process.env))

export function platformMessage(e: unknown): string {
  if (e instanceof SuperPdpError) {
    if (e.code === "AUTH") return "Connexion à Super PDP refusée : vérifiez les identifiants de l'application Super PDP dans les réglages."
    if (e.code === "NETWORK") return "Super PDP ne répond pas pour le moment. Réessayez dans quelques minutes."
    if (e.code === "REJECTED") return `Facture refusée par Super PDP${e.detail ? ` : ${e.detail}` : "."}`
    return "Super PDP a renvoyé une erreur. Réessayez plus tard."
  }
  return "Erreur lors de l'échange avec Super PDP."
}

export function isTransmissionEnabled(companyId: string, deps: Deps = {}): boolean {
  return transmissionEnabledFor(configOf(deps), companyId)
}

/** Suivi de la facture sur la plateforme (lecture seule). */
export async function getTransmission(db: PrismaClient, companyId: string, invoiceId: string, deps: Deps = {}): Promise<TransmissionView> {
  const config = configOf(deps)
  if (!transmissionEnabledFor(config, companyId)) return { state: "DISABLED" }
  const inv = await db.invoice.findFirst({ where: { id: invoiceId, companyId }, select: { id: true, status: true } })
  if (!inv || inv.status === "DRAFT") return { state: "DISABLED" }
  try {
    const found = await findOutgoing(config, inv.id, deps.fetch)
    if (!found) return { state: "NOT_SENT" }
    const full = found.events.length ? found : await getInvoiceEvents(config, found.id, deps.fetch)
    return { state: "SENT", remoteId: found.id, status: currentState(full.events) }
  } catch (e) {
    console.error("[facture-electronique] suivi indisponible", e instanceof SuperPdpError ? e.message : "erreur")
    return { state: "UNAVAILABLE", message: platformMessage(e) }
  }
}

/** Dépose la facture (PDF Factur-X) sur la plateforme ; une pièce déjà déposée n'est jamais renvoyée. */
export async function transmitInvoice(db: PrismaClient, companyId: string, invoiceId: string, deps: Deps = {}): Promise<TransmitResult> {
  const config = configOf(deps)
  if (!transmissionEnabledFor(config, companyId)) return { ok: false, error: "La transmission par plateforme agréée n'est pas activée pour cette société." }
  const built = await buildFacturXPdf(db, companyId, invoiceId)
  if (built.status === "NOT_FOUND") return { ok: false, error: "Facture introuvable." }
  if (built.status === "DRAFT") return { ok: false, error: "Émettez la facture avant de la transmettre." }
  if (built.status === "INCOMPLETE") return { ok: false, error: `Facture électronique impossible : ${built.issues.map((i) => i.message).join(" ; ")}.` }
  try {
    const existing = await findOutgoing(config, invoiceId, deps.fetch)
    if (existing) return { ok: false, error: `La facture ${built.number} est déjà déposée sur Super PDP.` }
    const sent = await sendFacturX(config, built.pdf, invoiceId, deps.fetch)
    console.info("[facture-electronique] transmission=deposee")
    return { ok: true, remoteId: sent.id, status: currentState(sent.events) }
  } catch (e) {
    console.error("[facture-electronique] transmission en échec", e instanceof SuperPdpError ? e.message : "erreur")
    return { ok: false, error: platformMessage(e) }
  }
}
