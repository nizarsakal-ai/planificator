/**
 * Lot PA1 — plateforme agréée Super PDP : réglages et lecture des statuts (sans appel réseau, testable).
 *
 * Réglages (variables d'environnement, posées par le titulaire du compte dans Vercel) :
 *  - SUPERPDP_CLIENT_ID / SUPERPDP_CLIENT_SECRET : identifiants de l'application créée dans l'espace Super PDP ;
 *  - SUPERPDP_COMPANY_ID : identifiant Planificator de la seule société autorisée à transmettre avec ce compte ;
 *  - SUPERPDP_API_URL (facultatif) : adresse de l'API, https://api.superpdp.tech par défaut.
 * Sans ces trois réglages, ou pour une autre société, la transmission n'apparaît pas.
 */

export interface SuperPdpConfig { apiUrl: string; clientId: string; clientSecret: string; companyId: string }

export const SUPERPDP_DEFAULT_URL = "https://api.superpdp.tech"

export function superPdpConfig(env: Record<string, string | undefined>): SuperPdpConfig | null {
  const clientId = env.SUPERPDP_CLIENT_ID?.trim(), clientSecret = env.SUPERPDP_CLIENT_SECRET?.trim(), companyId = env.SUPERPDP_COMPANY_ID?.trim()
  if (!clientId || !clientSecret || !companyId) return null
  const raw = env.SUPERPDP_API_URL?.trim() || SUPERPDP_DEFAULT_URL
  let apiUrl: string
  try {
    const u = new URL(raw)
    if (u.protocol !== "https:") return null
    apiUrl = u.origin
  } catch { return null }
  return { apiUrl, clientId, clientSecret, companyId }
}

/** La société de la session peut-elle transmettre ? (compte Super PDP rattaché à une seule société) */
export function transmissionEnabledFor(config: SuperPdpConfig | null, companyId: string): config is SuperPdpConfig {
  return !!config && config.companyId === companyId
}

export type TransmissionTone = "pending" | "ok" | "error"
export interface TransmissionEvent { statusCode: string; at: string; reason: string | null }
export interface TransmissionState { label: string; tone: TransmissionTone; statusCode: string; at: string; reason: string | null }

/** Libellés en français des statuts du cycle de vie (fr:2xx) et des étapes techniques de la plateforme (api:*). */
const LABELS: Record<string, { label: string; tone: TransmissionTone }> = {
  "api:uploaded": { label: "Déposée sur la plateforme", tone: "pending" },
  "api:validated": { label: "Contrôlée par la plateforme", tone: "pending" },
  "api:invalid": { label: "Refusée par les contrôles de la plateforme", tone: "error" },
  "api:sent": { label: "Transmise à la plateforme du client", tone: "pending" },
  "api:rejected": { label: "Rejetée par la plateforme du client", tone: "error" },
  "api:received": { label: "Reçue", tone: "ok" },
  "api:acknowledged": { label: "Reçue par la plateforme du client", tone: "ok" },
  "api:accepted": { label: "Acceptée par la plateforme du client", tone: "ok" },
  "fr:200": { label: "Déposée", tone: "pending" },
  "fr:201": { label: "Émise", tone: "pending" },
  "fr:202": { label: "Reçue par la plateforme du client", tone: "ok" },
  "fr:203": { label: "Mise à disposition du client", tone: "ok" },
  "fr:204": { label: "Prise en charge par le client", tone: "ok" },
  "fr:205": { label: "Approuvée par le client", tone: "ok" },
  "fr:206": { label: "Approuvée partiellement par le client", tone: "ok" },
  "fr:207": { label: "Contestée par le client", tone: "error" },
  "fr:208": { label: "Suspendue par le client", tone: "pending" },
  "fr:209": { label: "Complétée", tone: "ok" },
  "fr:210": { label: "Refusée par le client", tone: "error" },
  "fr:211": { label: "Paiement transmis par le client", tone: "ok" },
  "fr:212": { label: "Encaissée", tone: "ok" },
  "fr:213": { label: "Rejetée", tone: "error" },
  "fr:501": { label: "Irrecevable", tone: "error" },
}

export function statusLabel(code: string): { label: string; tone: TransmissionTone } {
  return LABELS[code] ?? { label: `Étape ${code}`, tone: "pending" }
}

/**
 * État affiché : le dernier statut de cycle de vie (fr:*) prime ; à défaut, la dernière étape technique (api:*).
 * Les accusés destinés à l'administration (ppf:*) ne sont pas montrés.
 */
export function currentState(events: TransmissionEvent[]): TransmissionState | null {
  const shown = events.filter((e) => e.statusCode.startsWith("fr:") || e.statusCode.startsWith("api:"))
  if (shown.length === 0) return null
  const sorted = [...shown].sort((a, b) => a.at.localeCompare(b.at))
  const fr = sorted.filter((e) => e.statusCode.startsWith("fr:"))
  const last = (fr.length ? fr : sorted)[(fr.length ? fr : sorted).length - 1]
  // Une erreur technique postérieure au dernier statut fr:* reste visible.
  const lastAny = sorted[sorted.length - 1]
  const pick = statusLabel(lastAny.statusCode).tone === "error" ? lastAny : last
  const l = statusLabel(pick.statusCode)
  return { label: l.label, tone: l.tone, statusCode: pick.statusCode, at: pick.at, reason: pick.reason }
}

/** Lecture tolérante d'un événement renvoyé par l'API (champs inconnus ignorés). */
export function parseEvent(raw: unknown): TransmissionEvent | null {
  if (!raw || typeof raw !== "object") return null
  const r = raw as Record<string, unknown>
  if (typeof r.status_code !== "string" || typeof r.created_at !== "string") return null
  const data = r.data && typeof r.data === "object" ? (r.data as Record<string, unknown>) : null
  const details = Array.isArray(r.details) ? (r.details as Record<string, unknown>[]) : []
  const reason = (typeof data?.reason === "string" && data.reason) || details.map((d) => (typeof d?.reason === "string" ? d.reason : "")).find(Boolean) || (typeof r.status_text === "string" && r.status_code.endsWith("invalid") ? r.status_text : "")
  return { statusCode: r.status_code, at: r.created_at, reason: reason ? String(reason).slice(0, 500) : null }
}
