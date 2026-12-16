/**
 * Lot PA1 — appels à l'API Super PDP (OAuth 2.1 « client credentials », jeton gardé en mémoire jusqu'à expiration).
 * Aucun secret n'est journalisé ; les erreurs remontent un code stable, jamais la réponse brute.
 */
import { parseEvent, type SuperPdpConfig, type TransmissionEvent } from "./superpdp.core"

export type Fetch = typeof fetch

export class SuperPdpError extends Error {
  constructor(public code: "AUTH" | "HTTP" | "NETWORK" | "REJECTED", public httpStatus: number | null, public detail: string | null = null) {
    super(`SUPERPDP_${code}${httpStatus ? `_${httpStatus}` : ""}`)
    this.name = "SuperPdpError"
  }
}

export interface RemoteInvoice { id: number; externalId: string | null; createdAt: string; events: TransmissionEvent[] }

const TIMEOUT_MS = 20_000
let cachedToken: { key: string; token: string; expiresAt: number } | null = null

/** Pour les tests : oublie le jeton en mémoire. */
export function resetSuperPdpTokenCache() { cachedToken = null }

async function call(f: Fetch, url: string, init: RequestInit): Promise<Response> {
  try {
    return await f(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" })
  } catch {
    throw new SuperPdpError("NETWORK", null)
  }
}

async function accessToken(config: SuperPdpConfig, f: Fetch, now: number): Promise<string> {
  const key = `${config.apiUrl}|${config.clientId}`
  if (cachedToken && cachedToken.key === key && cachedToken.expiresAt > now + 60_000) return cachedToken.token
  const res = await call(f, `${config.apiUrl}/oauth2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: config.clientId, client_secret: config.clientSecret }).toString(),
  })
  if (res.status !== 200) throw new SuperPdpError("AUTH", res.status)
  const body = (await res.json().catch(() => null)) as { access_token?: unknown; expires_in?: unknown } | null
  if (!body || typeof body.access_token !== "string") throw new SuperPdpError("AUTH", res.status)
  const ttl = typeof body.expires_in === "number" && body.expires_in > 0 ? body.expires_in * 1000 : 30 * 60_000
  cachedToken = { key, token: body.access_token, expiresAt: now + ttl }
  return body.access_token
}

async function authed(config: SuperPdpConfig, f: Fetch, path: string, init: RequestInit = {}, now = Date.now()): Promise<Response> {
  const token = await accessToken(config, f, now)
  const res = await call(f, `${config.apiUrl}${path}`, { ...init, headers: { ...(init.headers ?? {}), Authorization: `Bearer ${token}` } })
  if (res.status === 401) { cachedToken = null; throw new SuperPdpError("AUTH", 401) }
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
export async function sendFacturX(config: SuperPdpConfig, pdf: Uint8Array, externalId: string, f: Fetch = fetch): Promise<RemoteInvoice> {
  const res = await authed(config, f, `/v1.beta/invoices?external_id=${encodeURIComponent(externalId)}`, {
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
export async function findOutgoing(config: SuperPdpConfig, externalId: string, f: Fetch = fetch): Promise<RemoteInvoice | null> {
  let before: number | null = null
  for (let page = 0; page < 5; page++) {
    const q = new URLSearchParams({ direction: "out", order: "desc", limit: "1000" })
    if (before !== null) q.set("ending_before_id", String(before))
    const res = await authed(config, f, `/v1.beta/invoices?${q.toString()}`)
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
export async function getInvoiceEvents(config: SuperPdpConfig, remoteId: number, f: Fetch = fetch): Promise<RemoteInvoice> {
  const res = await authed(config, f, `/v1.beta/invoices/${remoteId}`)
  if (res.status !== 200) throw new SuperPdpError("HTTP", res.status)
  const remote = toRemote(await res.json().catch(() => null))
  if (!remote) throw new SuperPdpError("HTTP", res.status)
  return remote
}
