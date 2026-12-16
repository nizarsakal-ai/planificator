/**
 * Lot PA2 — une connexion Super PDP par société (OAuth 2.1 « authorization code » + PKCE), pour un Planificator
 * commercialisé : chaque société cliente autorise Planificator à utiliser SON compte Super PDP.
 *
 * - Application OAuth unique de Planificator (éditeur) : SUPERPDP_CLIENT_ID / SUPERPDP_CLIENT_SECRET (Vercel) ;
 *   adresse de retour fixe `${NEXTAUTH_URL}/api/integrations/superpdp/callback`, à déclarer dans l'espace Super PDP.
 * - Démarrage (administrateur facturation de la société de session) : `state` de 32 octets (10 min) et vérificateur
 *   PKCE S256 gardés dans un cookie chiffré (AES-256-GCM, clé dérivée du secret de session du serveur), lié à la
 *   société, à l'utilisateur et au chemin OAuth. La table `integration_oauth_states` est réservée par contrainte à
 *   Google Agenda : pas de migration pour ce lot.
 * - Retour : cookie déchiffré, même société, même utilisateur, non expiré, `state` identique, puis cookie effacé ;
 *   le code d'autorisation est lui-même à usage unique chez Super PDP. Échange ; lecture de vérification (`companies/me`) ;
 *   refresh token chiffré dans le coffre (`OAUTH_REFRESH_TOKEN`, PENDING → vérifié → ACTIVE) ; jeton d'accès jamais stocké.
 * - Usage : rafraîchissement sous verrou de la connexion (coffre) ; Super PDP fait tourner le refresh token à chaque
 *   usage, la nouvelle valeur remplace l'ancienne dans la même transaction.
 * Aucun jeton, code, `state` ni vérificateur n'est journalisé ni renvoyé.
 * Pas de table nouvelle : connexion `integration_connections` de type `superpdp`, une par société.
 */
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto"
import type { PrismaClient } from "@prisma/client"
import { checkCredentialAttemptLimit } from "@/lib/integration/connectors/live/live-rate-limits"
import {
  activateCredential, assignCredentialsRef, failCredential, resolveCredential, revokeCredential, storeCredential, useCredentialUnderLock, type SecretProviderDeps,
} from "@/lib/integration/persistence/secret-provider.service"
import { resolveSecretEnvironment } from "@/lib/integration/secrets/keyring"
import { SecretProviderError } from "@/lib/integration/secrets/secret-errors"
import { SUPERPDP_DEFAULT_URL } from "./superpdp.core"

type Db = PrismaClient
type Env = Record<string, string | undefined>
export interface Ctx { companyId: string; userId: string }

export const SUPERPDP_CONNECTOR = "superpdp"
export const SUPERPDP_OAUTH_PATH = "/api/integrations/superpdp"
export const SUPERPDP_CALLBACK_PATH = `${SUPERPDP_OAUTH_PATH}/callback`
export const SUPERPDP_COOKIE = "superpdp_oauth"
export const STATE_TTL_MS = 10 * 60_000
const TIMEOUT_MS = 15_000
const MAX_BYTES = 64_000
const PRIVATE_HEADERS = { "Cache-Control": "private, no-store", Vary: "Cookie" } as const

export const SUPERPDP_MESSAGES = {
  connected: "Compte Super PDP connecté : vos factures émises peuvent être transmises par la plateforme agréée.",
  notConfigured: "Connexion Super PDP indisponible : l'application Planificator n'est pas encore déclarée sur ce serveur.",
  stateInvalid: "Lien de connexion expiré ou déjà utilisé : recommencez depuis les paramètres de facturation.",
  denied: "Connexion Super PDP annulée : aucune autorisation n'a été donnée.",
  noRefreshToken: "Super PDP n'a pas fourni d'autorisation durable : recommencez la connexion.",
  exchange: "Super PDP a refusé la connexion. Réessayez ; si le problème continue, vérifiez l'application Planificator dans l'espace Super PDP.",
  unavailable: "Super PDP ne répond pas pour le moment. Réessayez dans quelques minutes.",
  vault: "Le coffre à secrets n'est pas configuré sur ce serveur : connexion impossible.",
  disconnected: "Compte Super PDP déconnecté : Planificator ne peut plus transmettre de factures en votre nom.",
} as const

// ─── Configuration ───────────────────────────────────────────────────────────

export interface SuperPdpAppConfig { apiUrl: string; clientId: string; clientSecret: string; redirectUri: string }

/** Application OAuth de Planificator, ou `null` (connexion indisponible). En ligne : HTTPS obligatoire. */
export function readSuperPdpAppConfig(env: Env = process.env): SuperPdpAppConfig | null {
  const clientId = (env.SUPERPDP_CLIENT_ID ?? "").trim(), clientSecret = (env.SUPERPDP_CLIENT_SECRET ?? "").trim()
  if (!clientId || clientId.length > 200 || /\s/.test(clientId) || clientSecret.length < 8 || /\s/.test(clientSecret)) return null
  let api: URL, origin: URL
  try { api = new URL((env.SUPERPDP_API_URL ?? "").trim() || SUPERPDP_DEFAULT_URL) } catch { return null }
  if (api.protocol !== "https:") return null
  try { origin = new URL((env.NEXTAUTH_URL ?? "").trim()) } catch { return null }
  const local = origin.hostname === "localhost" || origin.hostname === "127.0.0.1"
  if (origin.pathname !== "/" || origin.search || origin.hash || origin.username || origin.password) return null
  if (origin.protocol !== "https:" && !(local && origin.protocol === "http:")) return null
  if ((env.VERCEL_ENV === "production" || env.VERCEL_ENV === "preview") && origin.protocol !== "https:") return null
  return { apiUrl: api.origin, clientId, clientSecret, redirectUri: `${origin.origin}${SUPERPDP_CALLBACK_PATH}` }
}

// ─── Aléa, empreintes, PKCE ──────────────────────────────────────────────────

const b64url = (b: Buffer) => b.toString("base64url")
export const sha256Hex = (v: string) => createHash("sha256").update(v).digest("hex")
export const pkceChallenge = (verifier: string) => b64url(createHash("sha256").update(verifier).digest())
const sameHex = (a: string, b: string) => /^[0-9a-f]{64}$/.test(a) && /^[0-9a-f]{64}$/.test(b) && timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"))
export interface Rng { bytes(n: number): Buffer }
const defaultRng: Rng = { bytes: (n) => randomBytes(n) }

// ─── Appels HTTP bornés vers l'hôte Super PDP configuré ──────────────────────

export type Http = (url: string, init: RequestInit) => Promise<Response>
export const nativeHttp: Http = (url, init) => fetch(url, { ...init, redirect: "manual", cache: "no-store", credentials: "omit", signal: AbortSignal.timeout(TIMEOUT_MS) })

export class SuperPdpOAuthError extends Error {
  constructor(public code: "AUTH" | "UNAVAILABLE") { super(`SUPERPDP_OAUTH_${code}`); this.name = "SuperPdpOAuthError" }
}

async function readJson(r: Response): Promise<Record<string, unknown>> {
  const text = await r.text().catch(() => "")
  if (Buffer.byteLength(text, "utf8") > MAX_BYTES) return {}
  try { const v = text ? JSON.parse(text) : {}; return v && typeof v === "object" && !Array.isArray(v) ? v : {} } catch { return {} }
}
const isToken = (v: unknown): v is string => typeof v === "string" && v.length >= 8 && v.length <= 4096 && !/\s/.test(v)

async function tokenPost(http: Http, cfg: SuperPdpAppConfig, form: Record<string, string>): Promise<Record<string, unknown>> {
  let r: Response
  try {
    r = await http(`${cfg.apiUrl}/oauth2/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body: new URLSearchParams(form).toString() })
  } catch { throw new SuperPdpOAuthError("UNAVAILABLE") }
  if (r.status === 400 || r.status === 401 || r.status === 403) throw new SuperPdpOAuthError("AUTH")
  if (r.status < 200 || r.status >= 300) throw new SuperPdpOAuthError("UNAVAILABLE")
  return readJson(r)
}

export async function exchangeCode(http: Http, cfg: SuperPdpAppConfig, code: string, verifier: string): Promise<{ accessToken: string; refreshToken: string | null }> {
  const b = await tokenPost(http, cfg, { grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: cfg.redirectUri, client_id: cfg.clientId, client_secret: cfg.clientSecret })
  if (!isToken(b.access_token)) throw new SuperPdpOAuthError("UNAVAILABLE")
  return { accessToken: b.access_token, refreshToken: isToken(b.refresh_token) ? b.refresh_token : null }
}

export async function refreshAccess(http: Http, cfg: SuperPdpAppConfig, refreshToken: string): Promise<{ accessToken: string; newRefreshToken: string | null }> {
  const b = await tokenPost(http, cfg, { grant_type: "refresh_token", refresh_token: refreshToken, client_id: cfg.clientId, client_secret: cfg.clientSecret })
  if (!isToken(b.access_token)) throw new SuperPdpOAuthError("UNAVAILABLE")
  // Rotation obligatoire (OAuth 2.1) : la nouvelle valeur remplace l'ancienne ; jamais de remplacement par une valeur vide.
  return { accessToken: b.access_token, newRefreshToken: isToken(b.refresh_token) && b.refresh_token !== refreshToken ? b.refresh_token : null }
}

/** Lecture de vérification : société Super PDP rattachée au jeton (dénomination, numéro). */
export async function probeCompany(http: Http, cfg: SuperPdpAppConfig, accessToken: string): Promise<{ name: string; number: string | null }> {
  let r: Response
  try { r = await http(`${cfg.apiUrl}/v1.beta/companies/me`, { method: "GET", headers: { authorization: `Bearer ${accessToken}`, accept: "application/json" } }) } catch { throw new SuperPdpOAuthError("UNAVAILABLE") }
  if (r.status === 401 || r.status === 403) throw new SuperPdpOAuthError("AUTH")
  if (r.status !== 200) throw new SuperPdpOAuthError("UNAVAILABLE")
  const b = await readJson(r)
  const name = typeof b.formal_name === "string" && b.formal_name.trim() ? b.formal_name.trim().slice(0, 200) : "Société Super PDP"
  const number = typeof b.number === "string" ? b.number.slice(0, 40) : typeof b.company_number === "string" ? b.company_number.slice(0, 40) : null
  return { name, number }
}

async function revokeRemote(http: Http, cfg: SuperPdpAppConfig, refreshToken: string): Promise<boolean> {
  try {
    const r = await http(`${cfg.apiUrl}/oauth2/revoke`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token: refreshToken, token_type_hint: "refresh_token", client_id: cfg.clientId, client_secret: cfg.clientSecret }).toString() })
    return r.status === 200
  } catch { return false }
}

// ─── Connexion de la société ─────────────────────────────────────────────────

export interface SuperPdpConnection { id: string; status: string; credentialStatus: string; companyName: string | null }

export async function findSuperPdpConnection(db: Db, companyId: string): Promise<SuperPdpConnection | null> {
  const c = await db.integrationConnection.findFirst({
    where: { companyId, connectorType: SUPERPDP_CONNECTOR, status: { not: "ARCHIVED" } },
    orderBy: { createdAt: "desc" }, select: { id: true, status: true, credentialStatus: true, config: true },
  })
  if (!c) return null
  const cfg = c.config && typeof c.config === "object" && !Array.isArray(c.config) ? (c.config as Record<string, unknown>) : {}
  return { id: c.id, status: c.status, credentialStatus: c.credentialStatus, companyName: typeof cfg.companyName === "string" ? cfg.companyName : null }
}

/** Connexion utilisable : statut ACTIVE et autorisation ACTIVE dans le coffre. */
export const isConnected = (c: SuperPdpConnection | null): boolean => !!c && c.status === "ACTIVE" && c.credentialStatus === "ACTIVE"

async function ensureConnection(db: Db, companyId: string): Promise<string> {
  const existing = await findSuperPdpConnection(db, companyId)
  if (existing) {
    if (existing.status !== "ACTIVE") await db.integrationConnection.update({ where: { id_companyId: { id: existing.id, companyId } }, data: { status: "PENDING_AUTH" } })
    return existing.id
  }
  const c = await db.integrationConnection.create({
    data: { companyId, connectorType: SUPERPDP_CONNECTOR, displayName: "Super PDP (plateforme agréée)", status: "PENDING_AUTH", secretBackend: "PLATFORM_ENCRYPTED", config: {} },
    select: { id: true },
  })
  return c.id
}

// ─── Démarrage et retour ─────────────────────────────────────────────────────

// ─── Cookie d'état chiffré ───────────────────────────────────────────────────

interface StatePayload { v: 1; c: string; u: string; sh: string; cv: string; exp: number }

function cookieKey(env: Env): Buffer | null {
  const secret = (env.AUTH_SECRET || env.NEXTAUTH_SECRET || "").trim()
  if (secret.length < 16) return null
  return Buffer.from(hkdfSync("sha256", secret, "planificator", "superpdp-oauth-state-v1", 32))
}

export function sealState(p: StatePayload, env: Env, rng: Rng = defaultRng): string | null {
  const key = cookieKey(env)
  if (!key) return null
  const iv = rng.bytes(12)
  const c = createCipheriv("aes-256-gcm", key, iv)
  const body = Buffer.concat([c.update(JSON.stringify(p), "utf8"), c.final()])
  return b64url(Buffer.concat([iv, c.getAuthTag(), body]))
}

export function openState(value: string | null, env: Env): StatePayload | null {
  const key = cookieKey(env)
  if (!key || !value || value.length > 2000 || !/^[A-Za-z0-9_-]+$/.test(value)) return null
  const raw = Buffer.from(value, "base64url")
  if (raw.length < 29) return null
  try {
    const d = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12))
    d.setAuthTag(raw.subarray(12, 28))
    const p = JSON.parse(Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString("utf8")) as StatePayload
    return p && p.v === 1 && typeof p.c === "string" && typeof p.u === "string" && typeof p.sh === "string" && typeof p.cv === "string" && typeof p.exp === "number" ? p : null
  } catch { return null }
}

// ─── Démarrage et retour ─────────────────────────────────────────────────────

/** Prépare l'état (cookie chiffré) et renvoie l'adresse d'autorisation Super PDP ; `null` sans secret de session. */
export function startSuperPdpOAuth(ctx: Ctx, cfg: SuperPdpAppConfig, opts: { siren?: string | null; email?: string | null; now?: Date; rng?: Rng; env?: Env } = {}): { authUrl: string; cookie: string } | null {
  const rng = opts.rng ?? defaultRng, now = opts.now ?? new Date(), env = opts.env ?? process.env
  const state = b64url(rng.bytes(32)), verifier = b64url(rng.bytes(48))
  const cookie = sealState({ v: 1, c: ctx.companyId, u: ctx.userId, sh: sha256Hex(state), cv: verifier, exp: now.getTime() + STATE_TTL_MS }, env, rng)
  if (!cookie) return null
  const u = new URL(`${cfg.apiUrl}/oauth2/authorize`)
  const params: Record<string, string> = { client_id: cfg.clientId, redirect_uri: cfg.redirectUri, response_type: "code", state, code_challenge: pkceChallenge(verifier), code_challenge_method: "S256" }
  // Pré-remplissage proposé par Super PDP : la société cliente n'a pas à ressaisir son SIREN.
  if (opts.siren && /^\d{9}$/.test(opts.siren)) { params.superpdp_company_number = opts.siren; params.superpdp_company_number_scheme = "fr_siren" }
  if (opts.email && /^[^\s@]+@[^\s@]+$/.test(opts.email) && opts.email.length <= 200) params.login_hint = opts.email
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v)
  return { authUrl: u.toString(), cookie }
}

/** Vérifie le cookie d'état : même société, même utilisateur, non expiré, `state` identique. Renvoie le vérificateur PKCE. */
export function checkState(ctx: Ctx, input: { state: string | null; cookie: string | null }, now: Date, env: Env = process.env): string | null {
  if (!input.state || !/^[A-Za-z0-9_-]{43}$/.test(input.state)) return null
  const p = openState(input.cookie, env)
  if (!p || p.c !== ctx.companyId || p.u !== ctx.userId || p.exp <= now.getTime()) return null
  return sameHex(p.sh, sha256Hex(input.state)) ? p.cv : null
}

export interface CallbackDeps { http?: Http; secrets?: SecretProviderDeps; now?: () => Date; env?: Env }

/** Retour Super PDP : état, échange, vérification, coffre. Renvoie un message à afficher. */
export async function completeSuperPdpOAuth(
  db: Db, ctx: Ctx, cfg: SuperPdpAppConfig,
  input: { code: string | null; state: string | null; error: string | null; cookie: string | null },
  d: CallbackDeps = {},
): Promise<{ ok: boolean; message: string }> {
  const now = (d.now ?? (() => new Date()))()
  const verifier = checkState(ctx, { state: input.state, cookie: input.cookie }, now, d.env)
  if (!verifier) return { ok: false, message: SUPERPDP_MESSAGES.stateInvalid }
  if (input.error) return { ok: false, message: SUPERPDP_MESSAGES.denied }
  if (!input.code || input.code.length > 2048 || /\s/.test(input.code)) return { ok: false, message: SUPERPDP_MESSAGES.stateInvalid }
  const http = d.http ?? nativeHttp
  let tokens: Awaited<ReturnType<typeof exchangeCode>>
  try { tokens = await exchangeCode(http, cfg, input.code, verifier) } catch (e) { return { ok: false, message: e instanceof SuperPdpOAuthError && e.code === "AUTH" ? SUPERPDP_MESSAGES.exchange : SUPERPDP_MESSAGES.unavailable } }
  if (!tokens.refreshToken) return { ok: false, message: SUPERPDP_MESSAGES.noRefreshToken }
  const connectionId = await ensureConnection(db, ctx.companyId)
  const limited = await checkCredentialAttemptLimit(db, ctx, connectionId, now)
  if (limited) return { ok: false, message: limited }
  let versionId: string
  try {
    await assignCredentialsRef(db, { companyId: ctx.companyId, connectionId })
    versionId = (await storeCredential(db, { companyId: ctx.companyId, connectionId, secretKind: "OAUTH_REFRESH_TOKEN", plaintext: tokens.refreshToken, actorId: ctx.userId }, d.secrets)).versionId
  } catch (e) {
    if (e instanceof SecretProviderError) return { ok: false, message: SUPERPDP_MESSAGES.vault }
    throw e
  }
  let company: Awaited<ReturnType<typeof probeCompany>>
  try { company = await probeCompany(http, cfg, tokens.accessToken) } catch (e) {
    await failCredential(db, { companyId: ctx.companyId, connectionId, versionId, actorId: ctx.userId, reasonCode: e instanceof SuperPdpOAuthError && e.code === "AUTH" ? "AUTH_FAILED" : "SOURCE_UNAVAILABLE" }, d.secrets)
    return { ok: false, message: e instanceof SuperPdpOAuthError && e.code === "AUTH" ? SUPERPDP_MESSAGES.exchange : SUPERPDP_MESSAGES.unavailable }
  }
  await activateCredential(db, { companyId: ctx.companyId, connectionId, versionId, actorId: ctx.userId }, d.secrets)
  await db.integrationConnection.update({
    where: { id_companyId: { id: connectionId, companyId: ctx.companyId } },
    data: { status: "ACTIVE", config: { companyName: company.name, companyNumber: company.number }, lastHealthCheckAt: now, lastSuccessfulRunAt: now, lastStableErrorCode: null },
  })
  return { ok: true, message: SUPERPDP_MESSAGES.connected }
}

// ─── Usage : jeton d'accès éphémère ──────────────────────────────────────────

export class SuperPdpNotConnectedError extends Error { constructor() { super("SUPERPDP_NOT_CONNECTED"); this.name = "SuperPdpNotConnectedError" } }

/**
 * Jeton d'accès pour UNE opération, jamais stocké. Rafraîchissement sous verrou de la connexion (coffre) ; le refresh
 * token tourné par Super PDP devient la nouvelle version ACTIVE dans la même transaction. Un refus d'authentification
 * marque la connexion en erreur (reconnexion demandée à l'écran).
 */
export async function superPdpAccessToken(db: Db, companyId: string, d: { http?: Http; secrets?: SecretProviderDeps; env?: Env } = {}): Promise<{ apiUrl: string; accessToken: string }> {
  const cfg = readSuperPdpAppConfig(d.env)
  if (!cfg) throw new SuperPdpNotConnectedError()
  const conn = await findSuperPdpConnection(db, companyId)
  if (!conn || !isConnected(conn)) throw new SuperPdpNotConnectedError()
  const http = d.http ?? nativeHttp
  try {
    const accessToken = await useCredentialUnderLock(
      db,
      { companyId, connectionId: conn.id, secretKind: "OAUTH_REFRESH_TOKEN", runtimeCallerId: "connector-runtime", environment: d.secrets?.environment ?? resolveSecretEnvironment() },
      async (refreshToken) => { const r = await refreshAccess(http, cfg, refreshToken); return { result: r.accessToken, replacement: r.newRefreshToken } },
      d.secrets,
    )
    return { apiUrl: cfg.apiUrl, accessToken }
  } catch (e) {
    if (e instanceof SuperPdpOAuthError && e.code === "AUTH") {
      await db.integrationConnection.update({ where: { id_companyId: { id: conn.id, companyId } }, data: { status: "ERROR", lastStableErrorCode: "AUTH_FAILED", lastFailedRunAt: new Date() } })
      throw new SuperPdpNotConnectedError()
    }
    throw e
  }
}

/** Déconnexion : révocation chez Super PDP au mieux, puis révocation locale et connexion désactivée. */
export async function disconnectSuperPdp(db: Db, ctx: Ctx, d: { http?: Http; secrets?: SecretProviderDeps; env?: Env } = {}): Promise<{ ok: boolean; message: string }> {
  const conn = await findSuperPdpConnection(db, ctx.companyId)
  if (!conn) return { ok: true, message: SUPERPDP_MESSAGES.disconnected }
  const cfg = readSuperPdpAppConfig(d.env)
  if (cfg && conn.credentialStatus === "ACTIVE") {
    try {
      const token = await resolveCredential(db, { companyId: ctx.companyId, connectionId: conn.id, secretKind: "OAUTH_REFRESH_TOKEN", runtimeCallerId: "revocation-service", environment: d.secrets?.environment ?? resolveSecretEnvironment() }, d.secrets)
      await revokeRemote(d.http ?? nativeHttp, cfg, token)
    } catch { /* révocation distante au mieux */ }
  }
  if (conn.credentialStatus === "ACTIVE") {
    try { await revokeCredential(db, { companyId: ctx.companyId, connectionId: conn.id, actorId: ctx.userId, reasonCode: "USER_DISCONNECTED" }, d.secrets) } catch (e) { if (!(e instanceof SecretProviderError)) throw e }
  }
  await db.integrationConnection.update({ where: { id_companyId: { id: conn.id, companyId: ctx.companyId } }, data: { status: "DISABLED" } })
  return { ok: true, message: SUPERPDP_MESSAGES.disconnected }
}

// ─── Réponses HTTP des routes ────────────────────────────────────────────────

export function cookieHeader(value: string, maxAgeSeconds: number, secure: boolean): string {
  return `${SUPERPDP_COOKIE}=${value}; Path=${SUPERPDP_OAUTH_PATH}; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure ? "; Secure" : ""}`
}
export function readCookie(request: Request, name: string): string | null {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const [k, ...rest] = part.trim().split("=")
    if (k === name) return rest.join("=") || null
  }
  return null
}
export function backToSettings(request: Request, ok: boolean, message: string): Response {
  const url = new URL("/factures/parametres", request.url)
  url.searchParams.set(ok ? "ok" : "erreur", message)
  return new Response(null, { status: 302, headers: { ...PRIVATE_HEADERS, Location: url.toString(), "Set-Cookie": cookieHeader("", 0, url.protocol === "https:") } })
}
export function redirectToSuperPdp(authUrl: string, cookie: string, secure: boolean): Response {
  return new Response(null, { status: 302, headers: { ...PRIVATE_HEADERS, Location: authUrl, "Set-Cookie": cookieHeader(cookie, STATE_TTL_MS / 1000, secure) } })
}
