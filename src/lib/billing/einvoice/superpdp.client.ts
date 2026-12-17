/**
 * Lots PA1-PA2 — appels à l'API Super PDP avec le jeton d'accès de LA société (voir superpdp-oauth.ts).
 * Aucun jeton n'est journalisé ; les erreurs remontent un code stable, jamais la réponse brute.
 */
import { parseEvent, type TransmissionEvent } from "./superpdp.core"

export type Fetch = typeof fetch
export interface SuperPdpSession { apiUrl: string; accessToken: string }

export class SuperPdpError extends Error {
  constructor(public code: "AUTH" | "HTTP" | "NETWORK" | "REJECTED" | "NOT_CONNECTED", public httpStatus: number | null, public detail: string | null = null) {
    super(`SUPERPDP_${code}${httpStatus ? `_${httpStatus}` : ""}`)
    this.name = "SuperPdpError"
  }
}

export interface RemoteInvoice { id: number; externalId: string | null; createdAt: string; events: TransmissionEvent[] }

const TIMEOUT_MS = 20_000

async function authed(s: SuperPdpSession, f: Fetch, path: string, init: RequestInit = {}): Promise<Response> {
  let res: Response
  try {
    res = await f(`${s.apiUrl}${path}`, { ...init, headers: { ...(init.headers ?? {}), Authorization: `Bearer ${s.accessToken}` }, signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store", redirect: "manual" })
  } catch {
    throw new SuperPdpError("NETWORK", null)
  }
  if (res.status === 401 || res.status === 403) throw new SuperPdpError("AUTH", res.status)
  return res
}

function toRemote(raw: unknown): RemoteInvoice | null {
  if (!raw || typeof raw !== "object") return null
  const r = raw as Record<string, unknown>
  if (typeof r.id !== "number") return null
  const events = Array.isArray(r.events) ? r.events.map(parseEvent).filter((e): e is TransmissionEvent => e !== null) : []
  return { id: r.id, externalId: typeof r.external_id === "string" ? r.external_id : null, createdAt: typeof r.created_at === "string" ? r.created_at : "", events }
}

/** Dépose une facture Factur-X (PDF) ; `externalId` = identifiant Planificator, pour la retrouver ensuite. */
export async function sendFacturX(s: SuperPdpSession, pdf: Uint8Array, externalId: string, f: Fetch = fetch): Promise<RemoteInvoice> {
  const res = await authed(s, f, `/v1.beta/invoices?external_id=${encodeURIComponent(externalId)}`, {
    method: "POST",
    headers: { "Content-Type": "application/pdf" },
    body: new Blob([pdf as BlobPart], { type: "application/pdf" }),
  })
  if (res.status === 400 || res.status === 422) {
    const body = (await res.json().catch(() => null)) as { message?: unknown } | null
    throw new SuperPdpError("REJECTED", res.status, typeof body?.message === "string" ? body.message.slice(0, 500) : null)
  }
  if (res.status !== 200 && res.status !== 201) throw new SuperPdpError("HTTP", res.status)
  const remote = toRemote(await res.json().catch(() => null))
  if (!remote) throw new SuperPdpError("HTTP", res.status)
  return remote
}

/** Facture sortante déjà déposée pour cet identifiant Planificator (recherche des plus récentes, 5 pages au plus). */
export async function findOutgoing(s: SuperPdpSession, externalId: string, f: Fetch = fetch): Promise<RemoteInvoice | null> {
  let before: number | null = null
  for (let page = 0; page < 5; page++) {
    const q = new URLSearchParams({ direction: "out", order: "desc", limit: "1000" })
    if (before !== null) q.set("ending_before_id", String(before))
    const res = await authed(s, f, `/v1.beta/invoices?${q.toString()}`)
    if (res.status !== 200) throw new SuperPdpError("HTTP", res.status)
    const body = (await res.json().catch(() => null)) as { data?: unknown; has_before?: unknown } | null
    const rows = Array.isArray(body?.data) ? body.data.map(toRemote).filter((r): r is RemoteInvoice => r !== null) : []
    const hit = rows.find((r) => r.externalId === externalId)
    if (hit) return hit
    if (rows.length === 0 || body?.has_before !== true) return null
    before = Math.min(...rows.map((r) => r.id))
  }
  return null
}

/** Facture déposée, avec tous ses événements. */
export async function getInvoiceEvents(s: SuperPdpSession, remoteId: number, f: Fetch = fetch): Promise<RemoteInvoice> {
  const res = await authed(s, f, `/v1.beta/invoices/${remoteId}`)
  if (res.status !== 200) throw new SuperPdpError("HTTP", res.status)
  const remote = toRemote(await res.json().catch(() => null))
  if (!remote) throw new SuperPdpError("HTTP", res.status)
  return remote
}

// ─── Lot PA3 — factures reçues ───

export interface IncomingInvoice { id: number; createdAt: string }
/** Taille maximale d'une facture reçue téléchargée (comme le dépôt manuel). */
export const MAX_INCOMING_BYTES = 10 * 1024 * 1024

/** Factures reçues les plus récentes (une page, ordre décroissant). */
export async function listIncoming(s: SuperPdpSession, limit = 100, f: Fetch = fetch): Promise<IncomingInvoice[]> {
  const q = new URLSearchParams({ direction: "in", order: "desc", limit: String(limit) })
  const res = await authed(s, f, `/v1.beta/invoices?${q.toString()}`)
  if (res.status !== 200) throw new SuperPdpError("HTTP", res.status)
  const body = (await res.json().catch(() => null)) as { data?: unknown } | null
  if (!Array.isArray(body?.data)) throw new SuperPdpError("HTTP", res.status)
  return body.data.flatMap((raw) => {
    const r = raw as Record<string, unknown> | null
    if (!r || typeof r.id !== "number" || (r.direction !== undefined && r.direction !== "in")) return []
    return [{ id: r.id, createdAt: typeof r.created_at === "string" ? r.created_at : "" }]
  })
}

/** Facture reçue au format Factur-X (PDF lisible + XML CII joint), convertie par Super PDP si elle a été reçue en UBL ou CII. */
export async function downloadFacturX(s: SuperPdpSession, remoteId: number, f: Fetch = fetch): Promise<Uint8Array> {
  const res = await authed(s, f, `/v1.beta/invoices/${remoteId}?format=factur-x`, { headers: { Accept: "application/pdf" } })
  if (res.status !== 200) throw new SuperPdpError("HTTP", res.status)
  const declared = Number(res.headers.get("content-length") ?? "0")
  if (declared > MAX_INCOMING_BYTES) throw new SuperPdpError("HTTP", res.status, "TOO_LARGE")
  const bytes = new Uint8Array(await res.arrayBuffer())
  if (bytes.length === 0 || bytes.length > MAX_INCOMING_BYTES) throw new SuperPdpError("HTTP", res.status, "TOO_LARGE")
  return bytes
}

// ─── Lot PA4 — statut « encaissée » ───

/** Envoie le statut « encaissée » (fr:212) d'une facture déposée ; sans détail, Super PDP retient le montant total de la facture. */
export async function declareCollected(s: SuperPdpSession, remoteId: number, f: Fetch = fetch): Promise<TransmissionEvent | null> {
  const res = await authed(s, f, "/v1.beta/invoice_events", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ invoice_id: remoteId, status_code: "fr:212" }),
  })
  if (res.status === 400 || res.status === 422) {
    const body = (await res.json().catch(() => null)) as { message?: unknown } | null
    throw new SuperPdpError("REJECTED", res.status, typeof body?.message === "string" ? body.message.slice(0, 500) : null)
  }
  if (res.status !== 200 && res.status !== 201) throw new SuperPdpError("HTTP", res.status)
  return parseEvent(await res.json().catch(() => null))
}

// ─── Lot PA6 — statut « refusée » d'une facture reçue ───

/** Envoie le statut « refusée » (fr:210) d'une facture reçue, avec le motif normalisé (MDT-113, norme AFNOR XP Z12-012). */
export async function declareRefused(s: SuperPdpSession, remoteId: number, reasonCode: string, f: Fetch = fetch): Promise<TransmissionEvent | null> {
  const res = await authed(s, f, "/v1.beta/invoice_events", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ invoice_id: remoteId, status_code: "fr:210", details: [{ reason: reasonCode }] }),
  })
  if (res.status === 400 || res.status === 422) {
    const body = (await res.json().catch(() => null)) as { message?: unknown } | null
    throw new SuperPdpError("REJECTED", res.status, typeof body?.message === "string" ? body.message.slice(0, 500) : null)
  }
  if (res.status !== 200 && res.status !== 201) throw new SuperPdpError("HTTP", res.status)
  return parseEvent(await res.json().catch(() => null))
}

// ─── Lot PA7 — statuts de l'acheteur sur une facture reçue ───

/** Statuts envoyés automatiquement par l'acheteur : « approuvée » (fr:205) et « paiement transmis » (fr:211). */
export type BuyerStatusCode = "fr:205" | "fr:211"

/** Envoie un statut de l'acheteur sur une facture reçue, sans détail (montant total de la facture). */
export async function declareBuyerStatus(s: SuperPdpSession, remoteId: number, statusCode: BuyerStatusCode, f: Fetch = fetch): Promise<TransmissionEvent | null> {
  const res = await authed(s, f, "/v1.beta/invoice_events", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ invoice_id: remoteId, status_code: statusCode }),
  })
  if (res.status === 400 || res.status === 422) {
    const body = (await res.json().catch(() => null)) as { message?: unknown } | null
    throw new SuperPdpError("REJECTED", res.status, typeof body?.message === "string" ? body.message.slice(0, 500) : null)
  }
  if (res.status !== 200 && res.status !== 201) throw new SuperPdpError("HTTP", res.status)
  return parseEvent(await res.json().catch(() => null))
}

// ─── Lot PA8 — statut « en litige » d'une facture reçue ───

/** Envoie le statut « en litige » (fr:207) d'une facture reçue, avec le motif normalisé (MDT-113). */
export async function declareDisputed(s: SuperPdpSession, remoteId: number, reasonCode: string, f: Fetch = fetch): Promise<TransmissionEvent | null> {
  const res = await authed(s, f, "/v1.beta/invoice_events", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ invoice_id: remoteId, status_code: "fr:207", details: [{ reason: reasonCode }] }),
  })
  if (res.status === 400 || res.status === 422) {
    const body = (await res.json().catch(() => null)) as { message?: unknown } | null
    throw new SuperPdpError("REJECTED", res.status, typeof body?.message === "string" ? body.message.slice(0, 500) : null)
  }
  if (res.status !== 200 && res.status !== 201) throw new SuperPdpError("HTTP", res.status)
  return parseEvent(await res.json().catch(() => null))
}

// ─── Lot PA10 — annuaire national de la facturation électronique ───

export interface DirectoryLookup { active: boolean; identifier: string | null }

/** Le SIREN est-il inscrit, avec une adresse active, dans l'annuaire national (lu par Super PDP) ? */
export async function lookupDirectory(s: SuperPdpSession, siren: string, f: Fetch = fetch): Promise<DirectoryLookup> {
  const res = await authed(s, f, `/v1.beta/french_directory/entries?number=${encodeURIComponent(siren)}`, { headers: { Accept: "application/json" } })
  if (res.status !== 200) throw new SuperPdpError("HTTP", res.status)
  const body = (await res.json().catch(() => null)) as { data?: unknown } | null
  if (!Array.isArray(body?.data)) throw new SuperPdpError("HTTP", res.status)
  const entries = body.data.flatMap((raw) => {
    const r = raw as Record<string, unknown> | null
    return r && typeof r.identifier === "string" ? [{ identifier: r.identifier, active: r.is_active === true }] : []
  })
  const active = entries.find((e) => e.active)
  return { active: Boolean(active), identifier: active?.identifier ?? null }
}
