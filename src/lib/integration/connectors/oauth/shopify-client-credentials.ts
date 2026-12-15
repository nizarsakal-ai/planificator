/**
 * PLAN-INTEGRATION-PLATFORM-001 — LOT-8B (suite du 05/12/2026) : authentification Shopify par « client credentials grant ».
 *
 * Depuis le 1er janvier 2026, Shopify ne permet plus de créer d'application dans l'administration de la boutique : les
 * applications se créent dans le Dev Dashboard et n'affichent plus de jeton permanent. Le serveur échange l'identifiant
 * client (non secret) et la clé secrète (chiffrée dans le coffre) contre un jeton d'accès valable 24 heures
 * (documentation Shopify « Authenticate an app for stores in your organization », relue le 05/12/2026).
 *
 * - POST de formulaire vers l'hôte FIXE de la boutique (`<boutique>.myshopify.com`, validé) et le chemin FIXE du serveur
 *   de jetons (SECURITY-SPEC §24) : HTTPS, aucune redirection suivie, délai et taille bornés, sans cache.
 * - Aucun paramètre `scope` envoyé (Shopify l'ignore) : les droits RÉELLEMENT accordés sont relus dans la réponse.
 *   Lecture seule garantie : `read_orders` et `read_customers` exigés, tout droit d'écriture (`write_…`) refusé.
 * - Le jeton n'est jamais stocké en base, journalisé ni renvoyé : il reste en mémoire du processus, rattaché à la
 *   boutique, à l'identifiant client et à l'empreinte de la clé secrète, et il est renouvelé avant son échéance.
 * - Les erreurs de Shopify deviennent des codes stables ; le corps de la réponse n'est jamais conservé.
 */
import { createHash } from "node:crypto"
import { ConnectorSourceError } from "@/lib/connectors/connectors.core"
import { isShopDomain } from "@/lib/integration/connectors/live/live-catalog"
import type { TokenPost, TokenResponse } from "@/lib/integration/connectors/oauth/google-calendar-oauth"

export const SHOPIFY_TOKEN_PATH = "/admin/oauth/access_token"
export const SHOPIFY_REQUIRED_SCOPES = ["read_orders", "read_customers"] as const
/** Durée de vie maximale retenue pour un jeton (Shopify annonce 86 399 secondes). */
export const SHOPIFY_TOKEN_MAX_TTL_S = 86_400
/** Le jeton est renouvelé dès qu'il lui reste moins de cinq minutes. */
export const SHOPIFY_TOKEN_RENEW_MARGIN_MS = 5 * 60_000
const TOKEN_TIMEOUT_MS = 10_000
const TOKEN_MAX_BYTES = 64_000
const CACHE_MAX_ENTRIES = 200

export type ShopifyAuthReason = "CREDENTIALS_REFUSED" | "SHOP_NOT_PERMITTED" | "SCOPE_MISSING" | "WRITE_SCOPE"
/** Refus d'authentification Shopify : code stable AUTH_FAILED, avec la raison précise pour le message affiché. */
export class ShopifyAuthError extends ConnectorSourceError {
  constructor(readonly reason: ShopifyAuthReason) { super("AUTH_FAILED") }
}
export const SHOPIFY_AUTH_MESSAGES: Record<ShopifyAuthReason, string> = {
  CREDENTIALS_REFUSED: "Shopify a refusé l'identifiant client ou la clé secrète : recopiez-les depuis les paramètres de votre application Shopify, et vérifiez que l'application est bien installée sur la boutique.",
  SHOP_NOT_PERMITTED: "Shopify refuse cette boutique : l'application et la boutique doivent appartenir à la même organisation Shopify. Créez l'application avec le compte propriétaire de la boutique.",
  SCOPE_MISSING: "Il manque un droit de lecture : l'application Shopify doit avoir les droits read_orders et read_customers. Ajoutez-les dans une nouvelle version de l'application, acceptez la mise à jour sur la boutique, puis recommencez.",
  WRITE_SCOPE: "L'application Shopify possède un droit de modification : Planificator n'accepte que la lecture. Gardez seulement les droits read_orders et read_customers, puis recommencez.",
}

/** POST de formulaire vers le serveur de jetons de la boutique : hôte `.myshopify.com` validé et chemin fixe seulement. */
export const nativeShopifyTokenPost: TokenPost = async (host, path, form) => {
  if (!isShopDomain(host) || path !== SHOPIFY_TOKEN_PATH) throw new ConnectorSourceError("SOURCE_UNAVAILABLE")
  let r: Response
  try {
    r = await fetch(`https://${host}${path}`, {
      method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body: new URLSearchParams(form).toString(),
      redirect: "manual", cache: "no-store", credentials: "omit", signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS),
    })
  } catch { throw new ConnectorSourceError("SOURCE_UNAVAILABLE") }
  const declared = Number(r.headers.get("content-length") ?? "")
  if (Number.isFinite(declared) && declared > TOKEN_MAX_BYTES) { await r.body?.cancel().catch(() => undefined); throw new ConnectorSourceError("SOURCE_UNAVAILABLE") }
  const text = await r.text().catch(() => "")
  if (Buffer.byteLength(text, "utf8") > TOKEN_MAX_BYTES) throw new ConnectorSourceError("SOURCE_UNAVAILABLE")
  let body: unknown = {}
  try { body = text ? JSON.parse(text) : {} } catch { body = {} }
  return { status: r.status, body: body !== null && typeof body === "object" && !Array.isArray(body) ? (body as TokenResponse) : {} }
}

/** Jeton utilisable dans un en-tête : caractères ASCII visibles seulement, longueur bornée. */
const isAccessToken = (v: unknown): v is string => typeof v === "string" && /^[\x21-\x7e]{10,4096}$/.test(v)

/** Droits accordés (séparés par des virgules ou des espaces) : les deux lectures exigées, aucune écriture. */
export function checkShopifyScopes(scope: unknown): void {
  if (typeof scope !== "string") throw new ConnectorSourceError("SOURCE_UNAVAILABLE")
  const granted = new Set(scope.split(/[\s,]+/).filter(Boolean))
  for (const s of granted) if (s.startsWith("write_")) throw new ShopifyAuthError("WRITE_SCOPE")
  for (const s of SHOPIFY_REQUIRED_SCOPES) if (!granted.has(s)) throw new ShopifyAuthError("SCOPE_MISSING")
}

export interface ShopifyAccessToken { accessToken: string; expiresAt: number }

/** Échange l'identifiant client et la clé secrète contre un jeton d'accès de 24 heures, droits vérifiés. */
export async function exchangeShopifyClientCredentials(post: TokenPost, shopDomain: string, clientId: string, clientSecret: string, now: Date): Promise<ShopifyAccessToken> {
  if (!isShopDomain(shopDomain)) throw new ConnectorSourceError("SOURCE_UNAVAILABLE")
  let r: { status: number; body: TokenResponse }
  try {
    r = await post(shopDomain, SHOPIFY_TOKEN_PATH, { grant_type: "client_credentials", client_id: clientId, client_secret: clientSecret })
  } catch (e) {
    // Jamais le message d'origine (il pourrait reprendre la requête) : seulement un code stable.
    throw e instanceof ConnectorSourceError ? e : new ConnectorSourceError("SOURCE_UNAVAILABLE")
  }
  if (r.status < 200 || r.status >= 300) {
    if (r.body.error === "shop_not_permitted") throw new ShopifyAuthError("SHOP_NOT_PERMITTED")
    if (r.status === 400 || r.status === 401 || r.status === 403) throw new ShopifyAuthError("CREDENTIALS_REFUSED")
    throw new ConnectorSourceError(r.status === 429 ? "RATE_LIMITED" : "SOURCE_UNAVAILABLE")
  }
  if (!isAccessToken(r.body.access_token)) throw new ConnectorSourceError("SOURCE_UNAVAILABLE")
  checkShopifyScopes(r.body.scope)
  const n = r.body.expires_in
  const ttlSeconds = typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.min(n, SHOPIFY_TOKEN_MAX_TTL_S) : 0
  return { accessToken: r.body.access_token, expiresAt: now.getTime() + ttlSeconds * 1000 }
}

// ─── Jeton gardé en mémoire du processus, renouvelé avant son échéance ───────

interface CacheEntry extends ShopifyAccessToken { secretHash: string }
const cache = new Map<string, CacheEntry>()
const sha256Hex = (v: string) => createHash("sha256").update(v).digest("hex")

/** Vide la mémoire des jetons (révocation des identifiants, tests). */
export function clearShopifyTokenCache(): void { cache.clear() }

export interface ShopifyTokenProvider {
  /** Jeton d'accès en cours de validité ; un nouvel échange a lieu s'il manque ou s'il approche de son échéance. */
  get(): Promise<string>
  /** Oublie le jeton en mémoire : le prochain `get` refait l'échange. */
  invalidate(): void
}

export function shopifyTokenProvider(post: TokenPost, shopDomain: string, clientId: string, clientSecret: string, now: () => Date): ShopifyTokenProvider {
  const key = `${shopDomain}\n${clientId}`
  const secretHash = sha256Hex(clientSecret)
  return {
    async get() {
      const hit = cache.get(key)
      // Le jeton en mémoire ne sert qu'au porteur de la même clé secrète, et seulement loin de son échéance.
      if (hit && hit.secretHash === secretHash && hit.expiresAt - now().getTime() > SHOPIFY_TOKEN_RENEW_MARGIN_MS) return hit.accessToken
      cache.delete(key)
      const fresh = await exchangeShopifyClientCredentials(post, shopDomain, clientId, clientSecret, now())
      if (cache.size >= CACHE_MAX_ENTRIES) cache.clear()
      cache.set(key, { ...fresh, secretHash })
      return fresh.accessToken
    },
    invalidate() { cache.delete(key) },
  }
}
