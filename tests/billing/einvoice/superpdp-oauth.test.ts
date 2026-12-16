/** Lot PA2 — connexion Super PDP par société : configuration, adresse d'autorisation, jetons, routes. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import {
  checkState, completeSuperPdpOAuth, exchangeCode, openState, pkceChallenge, probeCompany, readSuperPdpAppConfig, refreshAccess, sha256Hex, startSuperPdpOAuth,
  SUPERPDP_CALLBACK_PATH, SUPERPDP_MESSAGES, SuperPdpOAuthError, type Http,
} from "@/lib/billing/einvoice/superpdp-oauth"

const ENV = { AUTH_SECRET: "secret-de-session-de-test-0123456789", SUPERPDP_CLIENT_ID: "app-id", SUPERPDP_CLIENT_SECRET: "app-secret-123", NEXTAUTH_URL: "https://www.planificatorpro.fr", VERCEL_ENV: "production" }
const CFG = readSuperPdpAppConfig(ENV)!

test("configuration : application déclarée, adresse de retour fixe, HTTPS en ligne", () => {
  assert.deepEqual(CFG, { apiUrl: "https://api.superpdp.tech", clientId: "app-id", clientSecret: "app-secret-123", redirectUri: `https://www.planificatorpro.fr${SUPERPDP_CALLBACK_PATH}` })
  assert.equal(CFG.redirectUri, "https://www.planificatorpro.fr/api/integrations/superpdp/callback")
  assert.equal(readSuperPdpAppConfig({ ...ENV, SUPERPDP_CLIENT_ID: "" }), null)
  assert.equal(readSuperPdpAppConfig({ ...ENV, SUPERPDP_CLIENT_SECRET: "court" }), null)
  assert.equal(readSuperPdpAppConfig({ ...ENV, NEXTAUTH_URL: "http://www.planificatorpro.fr" }), null)
  assert.equal(readSuperPdpAppConfig({ ...ENV, NEXTAUTH_URL: "https://x.fr/chemin" }), null)
  assert.equal(readSuperPdpAppConfig({ ...ENV, SUPERPDP_API_URL: "http://api.superpdp.tech" }), null)
  assert.ok(readSuperPdpAppConfig({ ...ENV, NEXTAUTH_URL: "http://localhost:3000", VERCEL_ENV: undefined }))
})

test("démarrage : cookie chiffré lié à la société et à l'utilisateur, PKCE S256, SIREN et e-mail pré-remplis", () => {
  const now = new Date("2026-12-16T10:00:00Z")
  const ctx = { companyId: "co1", userId: "u1" }
  const r = startSuperPdpOAuth(ctx, CFG, { siren: "123456789", email: "admin@galya.test", now, env: ENV })!
  const u = new URL(r.authUrl)
  assert.equal(u.origin + u.pathname, "https://api.superpdp.tech/oauth2/authorize")
  assert.equal(u.searchParams.get("response_type"), "code")
  assert.equal(u.searchParams.get("redirect_uri"), CFG.redirectUri)
  assert.equal(u.searchParams.get("code_challenge_method"), "S256")
  assert.equal(u.searchParams.get("superpdp_company_number"), "123456789")
  assert.equal(u.searchParams.get("superpdp_company_number_scheme"), "fr_siren")
  assert.equal(u.searchParams.get("login_hint"), "admin@galya.test")
  assert.equal(u.searchParams.has("client_secret"), false)
  const state = u.searchParams.get("state")!
  // Le cookie ne contient ni le state ni le vérificateur en clair.
  assert.ok(!r.cookie.includes(state))
  const p = openState(r.cookie, ENV)!
  assert.equal(p.c, "co1"); assert.equal(p.u, "u1"); assert.equal(p.sh, sha256Hex(state))
  assert.equal(u.searchParams.get("code_challenge"), pkceChallenge(p.cv))
  assert.equal(p.exp - now.getTime(), 10 * 60_000)
  // Contrôles du retour
  assert.equal(checkState(ctx, { state, cookie: r.cookie }, now, ENV), p.cv)
  assert.equal(checkState({ companyId: "co2", userId: "u1" }, { state, cookie: r.cookie }, now, ENV), null, "autre société")
  assert.equal(checkState({ companyId: "co1", userId: "u2" }, { state, cookie: r.cookie }, now, ENV), null, "autre utilisateur")
  assert.equal(checkState(ctx, { state, cookie: r.cookie }, new Date(now.getTime() + 10 * 60_000), ENV), null, "expiré")
  assert.equal(checkState(ctx, { state: "x".repeat(43), cookie: r.cookie }, now, ENV), null, "autre state")
  assert.equal(checkState(ctx, { state, cookie: null }, now, ENV), null, "sans cookie")
  const tampered = r.cookie.slice(0, -2) + (r.cookie.endsWith("AA") ? "BB" : "AA")
  assert.equal(checkState(ctx, { state, cookie: tampered }, now, ENV), null, "cookie modifié")
  assert.equal(checkState(ctx, { state, cookie: r.cookie }, now, { ...ENV, AUTH_SECRET: "un-autre-secret-de-session-9876" }), null, "autre clé")
  // Sans secret de session : pas de démarrage ; SIREN invalide : pas de pré-remplissage.
  assert.equal(startSuperPdpOAuth(ctx, CFG, { env: { ...ENV, AUTH_SECRET: "" } }), null)
  assert.equal(new URL(startSuperPdpOAuth(ctx, CFG, { siren: "12", env: ENV })!.authUrl).searchParams.has("superpdp_company_number"), false)
})

function http(routes: (url: string, init: RequestInit) => { status: number; body?: unknown }): { h: Http; calls: { url: string; init: RequestInit }[] } {
  const calls: { url: string; init: RequestInit }[] = []
  return { calls, h: async (url, init) => { calls.push({ url, init }); const r = routes(url, init); return new Response(r.body === undefined ? null : JSON.stringify(r.body), { status: r.status }) } }
}

test("jetons : échange avec PKCE, rotation du refresh token, refus traduits", async () => {
  const { h, calls } = http((url, init) => {
    const form = new URLSearchParams(String(init.body))
    if (form.get("grant_type") === "authorization_code") return { status: 200, body: { access_token: "acc-1234567", refresh_token: "ref-1234567" } }
    if (form.get("refresh_token") === "ref-1234567") return { status: 200, body: { access_token: "acc-2345678", refresh_token: "ref-2345678" } }
    if (form.get("refresh_token") === "ref-same-123") return { status: 200, body: { access_token: "acc-3456789", refresh_token: "ref-same-123" } }
    return { status: 400, body: { error: "invalid_grant" } }
  })
  const t = await exchangeCode(h, CFG, "code-abc", "verif")
  assert.deepEqual(t, { accessToken: "acc-1234567", refreshToken: "ref-1234567" })
  const form = new URLSearchParams(String(calls[0].init.body))
  assert.equal(calls[0].url, "https://api.superpdp.tech/oauth2/token")
  assert.equal(form.get("code_verifier"), "verif"); assert.equal(form.get("redirect_uri"), CFG.redirectUri)
  assert.deepEqual(await refreshAccess(h, CFG, "ref-1234567"), { accessToken: "acc-2345678", newRefreshToken: "ref-2345678" })
  assert.deepEqual(await refreshAccess(h, CFG, "ref-same-123"), { accessToken: "acc-3456789", newRefreshToken: null })
  await assert.rejects(refreshAccess(h, CFG, "ref-revoque-1"), (e: unknown) => e instanceof SuperPdpOAuthError && e.code === "AUTH")
  const down: Http = async () => { throw new TypeError("fetch failed") }
  await assert.rejects(exchangeCode(down, CFG, "c", "v"), (e: unknown) => e instanceof SuperPdpOAuthError && e.code === "UNAVAILABLE")
  const p = http(() => ({ status: 200, body: { formal_name: "GALYA EVENTS", number: "123456789" } }))
  assert.deepEqual(await probeCompany(p.h, CFG, "acc"), { name: "GALYA EVENTS", number: "123456789" })
  assert.equal((p.calls[0].init.headers as Record<string, string>).authorization, "Bearer acc")
})

test("retour : état invalide ou refus de l'utilisateur ⇒ rien n'est échangé ni stocké", async () => {
  let exchanged = 0
  const h: Http = async () => { exchanged++; return new Response("{}", { status: 200 }) }
  const db = {} as never
  const ctx = { companyId: "co1", userId: "u1" }
  const now = new Date("2026-12-16T10:00:00Z")
  const r = startSuperPdpOAuth(ctx, CFG, { now, env: ENV })!
  const state = new URL(r.authUrl).searchParams.get("state")!
  const d = { http: h, now: () => now, env: ENV }
  assert.deepEqual(await completeSuperPdpOAuth(db, ctx, CFG, { code: "c", state: "x".repeat(43), error: null, cookie: r.cookie }, d), { ok: false, message: SUPERPDP_MESSAGES.stateInvalid })
  assert.deepEqual(await completeSuperPdpOAuth(db, ctx, CFG, { code: "c", state: null, error: null, cookie: null }, d), { ok: false, message: SUPERPDP_MESSAGES.stateInvalid })
  assert.deepEqual(await completeSuperPdpOAuth(db, ctx, CFG, { code: null, state, error: "access_denied", cookie: r.cookie }, d), { ok: false, message: SUPERPDP_MESSAGES.denied })
  assert.deepEqual(await completeSuperPdpOAuth(db, { companyId: "co2", userId: "u1" }, CFG, { code: "c", state, error: null, cookie: r.cookie }, d), { ok: false, message: SUPERPDP_MESSAGES.stateInvalid })
  assert.equal(exchanged, 0)
})

test("câblage : routes gardées par l'accès facturation, société de session, carte des paramètres", () => {
  const routes = readFileSync("src/lib/billing/einvoice/superpdp-routes.ts", "utf8")
  assert.match(routes, /const g = await gate\(request, d\)\n  if \(!g\.ok\) return g\.response/)
  assert.equal((routes.match(/const g = await gate\(request, d\)/g) ?? []).length, 2)
  for (const r of ["connect", "callback"]) assert.match(readFileSync(`src/app/api/integrations/superpdp/${r}/route.ts`, "utf8"), /access: resolveBillingAccess/)
  const oauth = readFileSync("src/lib/billing/einvoice/superpdp-oauth.ts", "utf8")
  assert.doesNotMatch(oauth, /integrationOAuthState/, "table réservée à Google Agenda par contrainte")
  assert.match(oauth, /aes-256-gcm/)
  assert.match(oauth, /secretKind: "OAUTH_REFRESH_TOKEN"/)
  assert.match(oauth, /useCredentialUnderLock\(/)
  const settings = readFileSync("src/app/(dashboard)/factures/parametres/page.tsx", "utf8")
  assert.match(settings, /<SuperPdpConnectionCard /)
  const card = readFileSync("src/components/factures/SuperPdpConnectionCard.tsx", "utf8")
  assert.match(card, /href="\/api\/integrations\/superpdp\/connect"/)
  assert.match(card, /window\.confirm\(/)
})
