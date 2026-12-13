/**
 * PLAN-INTEGRATION-PLATFORM-001 — LOT-8B (05/12/2026) : authentification Shopify par identifiant client + clé secrète.
 * Tests purs (aucune base, aucun réseau : serveur de jetons et boutique simulés). Échange contre un jeton de 24 heures,
 * droits relus (lecture exigée, écriture refusée), codes stables, jeton gardé en mémoire et renouvelé avant son
 * échéance, nouvel échange unique quand la boutique refuse le jeton, hôte et chemin fixes, rien de secret dans les erreurs.
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { beforeEach, describe, it } from "node:test"
import { ConnectorSourceError } from "@/lib/connectors/connectors.core"
import type { FetchLike } from "@/lib/integration/connectors/live/live-http"
import { createLiveSource } from "@/lib/integration/connectors/live/live-sources"
import type { TokenPost } from "@/lib/integration/connectors/oauth/google-calendar-oauth"
import {
  SHOPIFY_AUTH_MESSAGES, SHOPIFY_TOKEN_PATH, SHOPIFY_TOKEN_RENEW_MARGIN_MS, ShopifyAuthError, checkShopifyScopes, clearShopifyTokenCache,
  exchangeShopifyClientCredentials, nativeShopifyTokenPost, shopifyTokenProvider,
} from "@/lib/integration/connectors/oauth/shopify-client-credentials"

const SHOP = "ma-boutique.myshopify.com"
const CLIENT_ID = "0123456789abcdef".repeat(2)
const SECRET = "shp" + "ss_" + "e".repeat(32)
const SCOPES = "read_orders,read_customers"
const T0 = new Date("2026-12-05T08:00:00Z")
const jeton = (n: number) => `jeton-de-test-${String(n).padStart(4, "0")}-${"t".repeat(16)}`

interface PostCall { host: string; path: string; form: Record<string, string> }
/** Serveur de jetons simulé : un nouveau jeton par échange (jeton-…-0001, 0002…), ou la réponse imposée. */
function tokenServer(reply?: (n: number) => { status: number; body: Record<string, unknown> }): { post: TokenPost; calls: PostCall[] } {
  const calls: PostCall[] = []
  const post: TokenPost = async (host, path, form) => {
    calls.push({ host, path, form })
    return reply ? reply(calls.length) : { status: 200, body: { access_token: jeton(calls.length), scope: SCOPES, expires_in: 86399 } }
  }
  return { post, calls }
}
/** Erreur attendue : code stable et, pour un refus d'authentification Shopify, sa raison. */
async function failure(p: Promise<unknown>): Promise<string> {
  try { await p; return "NO_ERROR" } catch (e) {
    if (e instanceof ShopifyAuthError) return `AUTH_FAILED/${e.reason}`
    return e instanceof ConnectorSourceError ? e.code : "OTHER"
  }
}

beforeEach(() => clearShopifyTokenCache())

describe("échange identifiant client + clé secrète contre un jeton", () => {
  it("POST vers la boutique validée et le chemin fixe ; aucun paramètre scope ; jeton et échéance rendus", async () => {
    const s = tokenServer()
    const t = await exchangeShopifyClientCredentials(s.post, SHOP, CLIENT_ID, SECRET, T0)
    assert.deepEqual(s.calls, [{ host: SHOP, path: "/admin/oauth/access_token", form: { grant_type: "client_credentials", client_id: CLIENT_ID, client_secret: SECRET } }])
    assert.deepEqual(t, { accessToken: jeton(1), expiresAt: T0.getTime() + 86_399_000 })
  })
  it("durée annoncée absente, nulle ou fantaisiste ⇒ jeton jamais gardé au-delà de 24 heures", async () => {
    for (const [expires_in, ttlMs] of [[undefined, 0], [0, 0], [-5, 0], ["86399", 0], [10 ** 9, 86_400_000]] as const) {
      const s = tokenServer(() => ({ status: 200, body: { access_token: jeton(1), scope: SCOPES, expires_in } }))
      assert.equal((await exchangeShopifyClientCredentials(s.post, SHOP, CLIENT_ID, SECRET, T0)).expiresAt, T0.getTime() + ttlMs, String(expires_in))
    }
  })
  it("hôte hors .myshopify.com ⇒ refus avant tout appel", async () => {
    const s = tokenServer()
    for (const host of ["evil.example.com", "a.myshopify.com.evil.com", "ma-boutique.myshopify.com/x", ""]) assert.equal(await failure(exchangeShopifyClientCredentials(s.post, host, CLIENT_ID, SECRET, T0)), "SOURCE_UNAVAILABLE", host)
    assert.equal(s.calls.length, 0)
  })
  it("refus de Shopify ⇒ codes stables et raison précise", async () => {
    const cases: [number, Record<string, unknown>, string][] = [
      [400, { error: "invalid_client" }, "AUTH_FAILED/CREDENTIALS_REFUSED"],
      [401, {}, "AUTH_FAILED/CREDENTIALS_REFUSED"],
      [403, {}, "AUTH_FAILED/CREDENTIALS_REFUSED"],
      [400, { error: "shop_not_permitted", error_description: "Client credentials cannot be performed on this shop." }, "AUTH_FAILED/SHOP_NOT_PERMITTED"],
      [429, {}, "RATE_LIMITED"],
      [302, {}, "SOURCE_UNAVAILABLE"],
      [404, {}, "SOURCE_UNAVAILABLE"],
      [500, {}, "SOURCE_UNAVAILABLE"],
    ]
    for (const [status, body, expected] of cases) assert.equal(await failure(exchangeShopifyClientCredentials(tokenServer(() => ({ status, body })).post, SHOP, CLIENT_ID, SECRET, T0)), expected, `${status} ${JSON.stringify(body)}`)
  })
  it("réponse 200 inattendue ⇒ source indisponible (jeton absent, mal formé, droits non renvoyés)", async () => {
    for (const body of [{}, { access_token: 12, scope: SCOPES }, { access_token: "court", scope: SCOPES }, { access_token: "jeton avec espace 0123456789", scope: SCOPES }, { access_token: `${jeton(1)}\r\nX-Injecte: 1`, scope: SCOPES }, { access_token: jeton(1) }, { access_token: jeton(1), scope: ["read_orders"] }]) {
      assert.equal(await failure(exchangeShopifyClientCredentials(tokenServer(() => ({ status: 200, body })).post, SHOP, CLIENT_ID, SECRET, T0)), "SOURCE_UNAVAILABLE", JSON.stringify(body))
    }
  })
  it("panne réseau ⇒ code stable ; le message d'origine (qui pourrait reprendre la clé secrète) n'est jamais repris", async () => {
    const post: TokenPost = async (_h, _p, form) => { throw new Error(`échec pour ${form.client_secret}`) }
    try { await exchangeShopifyClientCredentials(post, SHOP, CLIENT_ID, SECRET, T0); assert.fail("devait échouer") } catch (e) {
      assert.ok(e instanceof ConnectorSourceError); assert.equal(e.code, "SOURCE_UNAVAILABLE")
      assert.ok(!String(e).includes(SECRET) && !String((e as Error).stack).includes(SECRET))
    }
  })
})

describe("droits accordés : lecture seule", () => {
  it("read_orders et read_customers exigés (virgules ou espaces) ; un autre droit de lecture est toléré", () => {
    for (const ok of ["read_orders,read_customers", "read_customers read_orders", "read_orders, read_customers, read_products"]) assert.doesNotThrow(() => checkShopifyScopes(ok), ok)
  })
  it("droit manquant ⇒ refus ; droit de modification ⇒ refus, même si les lectures sont là", () => {
    const reason = (scope: unknown) => { try { checkShopifyScopes(scope); return "OK" } catch (e) { return e instanceof ShopifyAuthError ? e.reason : e instanceof ConnectorSourceError ? e.code : "OTHER" } }
    assert.equal(reason("read_orders"), "SCOPE_MISSING")
    assert.equal(reason("read_customers,read_products"), "SCOPE_MISSING")
    assert.equal(reason(""), "SCOPE_MISSING")
    assert.equal(reason("read_all_orders,read_customers"), "SCOPE_MISSING", "aucune correspondance approximative")
    assert.equal(reason("read_orders,read_customers,write_orders"), "WRITE_SCOPE")
    assert.equal(reason("write_orders,write_customers"), "WRITE_SCOPE")
    assert.equal(reason(undefined), "SOURCE_UNAVAILABLE")
  })
  it("l'échange refuse un jeton trop large ou trop étroit, avec un message en français sans donnée saisie", async () => {
    const with_ = (scope: string) => tokenServer(() => ({ status: 200, body: { access_token: jeton(1), scope, expires_in: 86399 } })).post
    assert.equal(await failure(exchangeShopifyClientCredentials(with_("read_orders"), SHOP, CLIENT_ID, SECRET, T0)), "AUTH_FAILED/SCOPE_MISSING")
    assert.equal(await failure(exchangeShopifyClientCredentials(with_("read_orders,read_customers,write_products"), SHOP, CLIENT_ID, SECRET, T0)), "AUTH_FAILED/WRITE_SCOPE")
    for (const m of Object.values(SHOPIFY_AUTH_MESSAGES)) { assert.ok(m.length > 40); assert.doesNotMatch(m, /shpss|shpat|myshopify/) }
  })
})

describe("jeton gardé en mémoire et renouvelé avant son échéance", () => {
  it("un seul échange tant que le jeton est valable ; nouvel échange quand il reste moins de cinq minutes", async () => {
    const s = tokenServer()
    let now = T0.getTime()
    const p = shopifyTokenProvider(s.post, SHOP, CLIENT_ID, SECRET, () => new Date(now))
    assert.equal(await p.get(), jeton(1)); assert.equal(await p.get(), jeton(1))
    now = T0.getTime() + 86_399_000 - SHOPIFY_TOKEN_RENEW_MARGIN_MS - 1000
    assert.equal(await p.get(), jeton(1), "encore loin de l'échéance")
    assert.equal(s.calls.length, 1)
    now = T0.getTime() + 86_399_000 - SHOPIFY_TOKEN_RENEW_MARGIN_MS + 1000
    assert.equal(await p.get(), jeton(2), "renouvelé AVANT l'expiration")
    now += 2 * 86_400_000
    assert.equal(await p.get(), jeton(3), "jeton expiré jamais resservi")
    assert.equal(s.calls.length, 3)
  })
  it("le jeton en mémoire est partagé par la même clé secrète seulement ; invalidate force un nouvel échange", async () => {
    const s = tokenServer()
    const now = () => T0
    const a = shopifyTokenProvider(s.post, SHOP, CLIENT_ID, SECRET, now)
    assert.equal(await a.get(), jeton(1))
    assert.equal(await shopifyTokenProvider(s.post, SHOP, CLIENT_ID, SECRET, now).get(), jeton(1), "même boutique, même identifiant, même clé")
    const autre = "shp" + "ss_" + "d".repeat(32)
    assert.equal(await shopifyTokenProvider(s.post, SHOP, CLIENT_ID, autre, now).get(), jeton(2), "autre clé secrète : jamais le jeton d'un autre porteur")
    assert.equal(s.calls[1].form.client_secret, autre)
    assert.equal(await shopifyTokenProvider(s.post, "autre-boutique.myshopify.com", CLIENT_ID, SECRET, now).get(), jeton(3), "autre boutique")
    a.invalidate()
    assert.equal(await a.get(), jeton(4))
  })
  it("un échange refusé ne laisse aucun jeton en mémoire ; durée inconnue ⇒ jamais réutilisé", async () => {
    let refuse = true
    const s = tokenServer((n) => (refuse ? { status: 401, body: {} } : { status: 200, body: { access_token: jeton(n), scope: SCOPES } }))
    const p = shopifyTokenProvider(s.post, SHOP, CLIENT_ID, SECRET, () => T0)
    assert.equal(await failure(p.get()), "AUTH_FAILED/CREDENTIALS_REFUSED")
    refuse = false
    assert.equal(await p.get(), jeton(2)); assert.equal(await p.get(), jeton(3), "sans durée annoncée, un échange par appel")
  })
})

describe("source Shopify avec identifiant client + clé secrète", () => {
  const config = { shopDomain: SHOP, clientId: CLIENT_ID }
  interface ApiCall { path: string; token: string }
  /** Boutique simulée : accepte les jetons de `accepted`, sinon 401. */
  function boutique(accepted: (token: string) => boolean): { fetch: FetchLike; calls: ApiCall[] } {
    const calls: ApiCall[] = []
    const fetch: FetchLike = async (input, init) => {
      const u = new URL(input)
      assert.equal(u.host, SHOP)
      calls.push({ path: u.pathname, token: init.headers["X-Shopify-Access-Token"] })
      const ok = accepted(init.headers["X-Shopify-Access-Token"])
      return { status: ok ? 200 : 401, text: async () => JSON.stringify(ok ? { shop: { id: 1 }, orders: [{ id: 5, name: "#5", created_at: "2026-12-01T10:00:00Z", total_price: "10.00", currency: "EUR", financial_status: "paid" }], customers: [] } : {}) }
    }
    return { fetch, calls }
  }
  it("la boutique reçoit le jeton de 24 heures, jamais la clé secrète ; un seul échange pour plusieurs lectures", async () => {
    const s = tokenServer(), b = boutique(() => true)
    const src = createLiveSource("shopify", SECRET, config, b.fetch, { shopifyTokenPost: s.post, now: () => T0 })
    await src.probe()
    const p = await src.fetchPage("orders", null)
    await src.fetchPage("customers", null)
    assert.equal(p.items.length, 1); assert.equal(p.cursor, "sid:5")
    assert.equal(s.calls.length, 1); assert.equal(s.calls[0].host, SHOP)
    assert.deepEqual(b.calls.map((c) => c.token), [jeton(1), jeton(1), jeton(1)])
    assert.ok(!JSON.stringify(b.calls).includes(SECRET))
  })
  it("la vérification des identifiants repart toujours d'un échange neuf", async () => {
    const s = tokenServer(), b = boutique(() => true)
    const opts = { shopifyTokenPost: s.post, now: () => T0 }
    await createLiveSource("shopify", SECRET, config, b.fetch, opts).probe()
    await createLiveSource("shopify", SECRET, config, b.fetch, opts).probe()
    assert.equal(s.calls.length, 2)
  })
  it("jeton refusé par la boutique avant son échéance ⇒ un seul nouvel échange, puis la lecture reprend", async () => {
    const s = tokenServer(), b = boutique((t) => t !== jeton(1))
    const src = createLiveSource("shopify", SECRET, config, b.fetch, { shopifyTokenPost: s.post, now: () => T0 })
    assert.equal((await src.fetchPage("orders", null)).items.length, 1)
    assert.deepEqual(b.calls.map((c) => c.token), [jeton(1), jeton(2)])
    assert.equal(s.calls.length, 2)
  })
  it("boutique qui refuse tout ⇒ AUTH_FAILED après un seul nouvel essai (aucune boucle)", async () => {
    const s = tokenServer(), b = boutique(() => false)
    const src = createLiveSource("shopify", SECRET, config, b.fetch, { shopifyTokenPost: s.post, now: () => T0 })
    assert.equal(await failure(src.fetchPage("orders", null)), "AUTH_FAILED")
    assert.equal(b.calls.length, 2); assert.equal(s.calls.length, 2)
  })
  it("clé secrète refusée ⇒ la boutique n'est jamais appelée ; raison conservée pour le message", async () => {
    const s = tokenServer(() => ({ status: 401, body: {} })), b = boutique(() => true)
    const src = createLiveSource("shopify", SECRET, config, b.fetch, { shopifyTokenPost: s.post, now: () => T0 })
    assert.equal(await failure(src.probe()), "AUTH_FAILED/CREDENTIALS_REFUSED")
    assert.equal(b.calls.length, 0); assert.equal(s.calls.length, 1, "aucun nouvel essai sur un refus du serveur de jetons")
  })
  it("ancien jeton permanent déjà enregistré : utilisé tel quel, sans échange ni nouvel essai", async () => {
    const ancien = "shp" + "at_" + "A".repeat(32)
    const s = tokenServer(), b = boutique((t) => t === ancien)
    await createLiveSource("shopify", ancien, { shopDomain: SHOP }, b.fetch, { shopifyTokenPost: s.post }).probe()
    await createLiveSource("shopify", ancien, config, b.fetch, { shopifyTokenPost: s.post }).probe()
    assert.deepEqual(b.calls.map((c) => c.token), [ancien, ancien]); assert.equal(s.calls.length, 0)
    const refus = boutique(() => false)
    assert.equal(await failure(createLiveSource("shopify", ancien, { shopDomain: SHOP }, refus.fetch, { shopifyTokenPost: s.post }).probe()), "AUTH_FAILED")
    assert.equal(refus.calls.length, 1)
  })
  it("clé secrète sans identifiant client en configuration ⇒ AUTH_FAILED sans aucun appel", async () => {
    const s = tokenServer(), b = boutique(() => true)
    assert.equal(await failure(createLiveSource("shopify", SECRET, { shopDomain: SHOP }, b.fetch, { shopifyTokenPost: s.post }).probe()), "AUTH_FAILED")
    assert.equal(b.calls.length + s.calls.length, 0)
  })
})

describe("appel réel borné vers le serveur de jetons", () => {
  it("hôte hors .myshopify.com ou autre chemin ⇒ refus sans appel réseau", async () => {
    const original = globalThis.fetch
    let calls = 0
    globalThis.fetch = (async () => { calls++; return new Response("{}") }) as typeof fetch
    try {
      assert.equal(await failure(nativeShopifyTokenPost("oauth2.googleapis.com", SHOPIFY_TOKEN_PATH, {})), "SOURCE_UNAVAILABLE")
      assert.equal(await failure(nativeShopifyTokenPost("a.myshopify.com.evil.com", SHOPIFY_TOKEN_PATH, {})), "SOURCE_UNAVAILABLE")
      assert.equal(await failure(nativeShopifyTokenPost(SHOP, "/admin/api/2026-10/orders.json", {})), "SOURCE_UNAVAILABLE")
      assert.equal(calls, 0)
    } finally { globalThis.fetch = original }
  })
  it("POST de formulaire en HTTPS, sans redirection ni cache ; réponse JSON lue, corps non JSON ignoré, réponse trop grosse refusée", async () => {
    const original = globalThis.fetch
    let seen: { url: string; init: RequestInit } | null = null
    let next: () => Response = () => new Response(JSON.stringify({ access_token: jeton(1), scope: SCOPES, expires_in: 86399 }))
    globalThis.fetch = (async (url: string, init: RequestInit) => { seen = { url, init }; return next() }) as typeof fetch
    try {
      const r = await nativeShopifyTokenPost(SHOP, SHOPIFY_TOKEN_PATH, { grant_type: "client_credentials", client_id: CLIENT_ID, client_secret: SECRET })
      assert.deepEqual(r, { status: 200, body: { access_token: jeton(1), scope: SCOPES, expires_in: 86399 } })
      const s = seen as unknown as { url: string; init: RequestInit }
      assert.equal(s.url, `https://${SHOP}/admin/oauth/access_token`)
      assert.equal(s.init.method, "POST"); assert.equal(s.init.redirect, "manual"); assert.equal(s.init.cache, "no-store"); assert.equal(s.init.credentials, "omit")
      assert.equal((s.init.headers as Record<string, string>)["content-type"], "application/x-www-form-urlencoded")
      assert.equal(s.init.body, `grant_type=client_credentials&client_id=${CLIENT_ID}&client_secret=${SECRET}`)
      next = () => new Response("<html>Oauth error</html>", { status: 400 })
      assert.deepEqual(await nativeShopifyTokenPost(SHOP, SHOPIFY_TOKEN_PATH, {}), { status: 400, body: {} })
      next = () => new Response("x".repeat(70_000))
      assert.equal(await failure(nativeShopifyTokenPost(SHOP, SHOPIFY_TOKEN_PATH, {})), "SOURCE_UNAVAILABLE")
      globalThis.fetch = (async () => { throw new Error(`panne ${SECRET}`) }) as typeof fetch
      assert.equal(await failure(nativeShopifyTokenPost(SHOP, SHOPIFY_TOKEN_PATH, {})), "SOURCE_UNAVAILABLE")
    } finally { globalThis.fetch = original }
  })
})

describe("contrôles statiques", () => {
  const c = readFileSync("src/lib/integration/connectors/oauth/shopify-client-credentials.ts", "utf8")
  it("aucun journal ; un seul appel réseau, gardé par l'hôte validé et le chemin fixe ; aucun paramètre scope envoyé", () => {
    assert.doesNotMatch(c, /console\.(?:log|info|warn|error)/)
    assert.equal(c.match(/\bfetch\(/g)?.length, 1)
    assert.match(c, /if \(!isShopDomain\(host\) \|\| path !== SHOPIFY_TOKEN_PATH\) throw/)
    assert.match(c, /redirect: "manual"/)
    assert.doesNotMatch(c, /scope:\s*["'`]/)
    assert.doesNotMatch(c, /prisma|PrismaClient/, "le jeton d'accès n'est jamais écrit en base")
  })
  it("textes d'aide de la carte Shopify : identifiant client et clé secrète, plus de jeton permanent à coller", () => {
    const catalog = readFileSync("src/lib/integration/connectors/live/live-catalog.ts", "utf8")
    assert.match(catalog, /name: "clientSecret"[^\n]*secret: true/)
    assert.match(catalog, /name: "clientId"[^\n]*secret: false/)
    assert.doesNotMatch(catalog, /name: "accessToken"/)
    assert.match(catalog, /read_orders et read_customers/)
  })
})
