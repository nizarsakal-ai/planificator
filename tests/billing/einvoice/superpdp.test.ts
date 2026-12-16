/** Lot PA1 — plateforme agréée Super PDP : réglages, statuts, appels API simulés, suivi et garde-fous. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { currentState, parseEvent, statusLabel, superPdpConfig, transmissionEnabledFor } from "@/lib/billing/einvoice/superpdp.core"
import { findOutgoing, getInvoiceEvents, resetSuperPdpTokenCache, sendFacturX, SuperPdpError, type Fetch } from "@/lib/billing/einvoice/superpdp.client"
import { getTransmission, platformMessage, transmitInvoice } from "@/lib/billing/einvoice/transmission.service"

const CONFIG = { apiUrl: "https://api.superpdp.tech", clientId: "id-test", clientSecret: "secret-test", companyId: "co1" }

test("réglages : trois variables requises, https seulement, société rattachée", () => {
  assert.equal(superPdpConfig({}), null)
  assert.equal(superPdpConfig({ SUPERPDP_CLIENT_ID: "a", SUPERPDP_CLIENT_SECRET: "b" }), null)
  assert.deepEqual(superPdpConfig({ SUPERPDP_CLIENT_ID: "a", SUPERPDP_CLIENT_SECRET: "b", SUPERPDP_COMPANY_ID: "co1" }), { apiUrl: "https://api.superpdp.tech", clientId: "a", clientSecret: "b", companyId: "co1" })
  assert.equal(superPdpConfig({ SUPERPDP_CLIENT_ID: "a", SUPERPDP_CLIENT_SECRET: "b", SUPERPDP_COMPANY_ID: "co1", SUPERPDP_API_URL: "http://evil.test" }), null)
  assert.equal(superPdpConfig({ SUPERPDP_CLIENT_ID: "a", SUPERPDP_CLIENT_SECRET: "b", SUPERPDP_COMPANY_ID: "co1", SUPERPDP_API_URL: "https://x.test/chemin" })?.apiUrl, "https://x.test")
  assert.equal(transmissionEnabledFor(CONFIG, "co1"), true)
  assert.equal(transmissionEnabledFor(CONFIG, "co2"), false)
  assert.equal(transmissionEnabledFor(null, "co1"), false)
})

test("statuts : libellés français, cycle de vie prioritaire, erreur récente visible", () => {
  assert.equal(statusLabel("fr:212").label, "Encaissée")
  assert.equal(statusLabel("fr:210").tone, "error")
  assert.equal(statusLabel("xx:1").label, "Étape xx:1")
  assert.equal(currentState([]), null)
  const s = currentState([
    { statusCode: "api:uploaded", at: "2026-12-16T10:00:00Z", reason: null },
    { statusCode: "fr:200", at: "2026-12-16T10:00:01Z", reason: null },
    { statusCode: "api:sent", at: "2026-12-16T10:00:05Z", reason: null },
    { statusCode: "ppf:flow-1", at: "2026-12-16T10:00:06Z", reason: null },
  ])
  assert.equal(s?.statusCode, "fr:200")
  const err = currentState([
    { statusCode: "fr:200", at: "2026-12-16T10:00:01Z", reason: null },
    { statusCode: "api:invalid", at: "2026-12-16T10:00:02Z", reason: "BR-FR-05" },
  ])
  assert.equal(err?.tone, "error"); assert.equal(err?.reason, "BR-FR-05")
  assert.deepEqual(parseEvent({ status_code: "fr:210", created_at: "t", details: [{ reason: "Prix erroné" }] }), { statusCode: "fr:210", at: "t", reason: "Prix erroné" })
  assert.equal(parseEvent({ nope: 1 }), null)
})

type Call = { url: string; init: RequestInit }
function fakeFetch(routes: (url: string, init: RequestInit) => { status: number; body?: unknown }): { f: Fetch; calls: Call[] } {
  const calls: Call[] = []
  const f = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input); calls.push({ url, init })
    const r = routes(url, init)
    return new Response(r.body === undefined ? null : JSON.stringify(r.body), { status: r.status, headers: { "Content-Type": "application/json" } })
  }) as Fetch
  return { f, calls }
}
const tokenRoute = (url: string) => (url.endsWith("/oauth2/token") ? { status: 200, body: { access_token: "tok", expires_in: 1800 } } : null)

test("client : jeton OAuth réutilisé, dépôt PDF avec external_id, recherche paginée", async () => {
  resetSuperPdpTokenCache()
  const { f, calls } = fakeFetch((url, init) => {
    const t = tokenRoute(url); if (t) return t
    if (url.includes("/v1.beta/invoices?external_id=inv-1") && init.method === "POST") return { status: 200, body: { id: 42, external_id: "inv-1", created_at: "c", events: [{ status_code: "api:uploaded", created_at: "2026-12-16T10:00:00Z" }] } }
    if (url.includes("direction=out") && !url.includes("ending_before_id")) return { status: 200, body: { data: [{ id: 50, external_id: "autre" }, { id: 49, external_id: "autre2" }], has_before: true } }
    if (url.includes("ending_before_id=49")) return { status: 200, body: { data: [{ id: 42, external_id: "inv-1" }], has_before: false } }
    if (url.endsWith("/v1.beta/invoices/42")) return { status: 200, body: { id: 42, external_id: "inv-1", events: [{ status_code: "fr:202", created_at: "2026-12-16T11:00:00Z" }] } }
    return { status: 404 }
  })
  const sent = await sendFacturX(CONFIG, new Uint8Array([37, 80, 68, 70]), "inv-1", f)
  assert.equal(sent.id, 42)
  const post = calls.find((c) => c.init.method === "POST" && c.url.includes("/v1.beta/invoices"))!
  assert.equal((post.init.headers as Record<string, string>)["Content-Type"], "application/pdf")
  assert.equal((post.init.headers as Record<string, string>).Authorization, "Bearer tok")
  const found = await findOutgoing(CONFIG, "inv-1", f)
  assert.equal(found?.id, 42)
  assert.equal((await getInvoiceEvents(CONFIG, 42, f)).events[0].statusCode, "fr:202")
  assert.equal(calls.filter((c) => c.url.endsWith("/oauth2/token")).length, 1, "un seul jeton pour plusieurs appels")
  const tokenBody = String(calls.find((c) => c.url.endsWith("/oauth2/token"))!.init.body)
  assert.match(tokenBody, /grant_type=client_credentials/)
})

test("client : erreurs traduites (identifiants refusés, facture refusée, réseau)", async () => {
  resetSuperPdpTokenCache()
  await assert.rejects(sendFacturX(CONFIG, new Uint8Array(), "x", fakeFetch(() => ({ status: 401 })).f), (e: unknown) => e instanceof SuperPdpError && e.code === "AUTH")
  resetSuperPdpTokenCache()
  const rejected = fakeFetch((url) => tokenRoute(url) ?? { status: 400, body: { message: "destination absente de l'annuaire" } }).f
  await assert.rejects(sendFacturX(CONFIG, new Uint8Array(), "x", rejected), (e: unknown) => e instanceof SuperPdpError && e.code === "REJECTED" && e.detail === "destination absente de l'annuaire")
  resetSuperPdpTokenCache()
  const down = (async () => { throw new TypeError("fetch failed") }) as Fetch
  await assert.rejects(findOutgoing(CONFIG, "x", down), (e: unknown) => e instanceof SuperPdpError && e.code === "NETWORK")
  assert.match(platformMessage(new SuperPdpError("AUTH", 401)), /identifiants/)
  assert.match(platformMessage(new SuperPdpError("REJECTED", 400, "motif")), /motif/)
  assert.doesNotMatch(platformMessage(new SuperPdpError("AUTH", 401)), /secret-test/)
})

test("service : désactivé sans réglage ou pour une autre société, brouillon exclu, suivi lu", async () => {
  resetSuperPdpTokenCache()
  const db = { invoice: { findFirst: async ({ where }: { where: { id: string; companyId: string } }) => (where.companyId === "co1" ? { id: where.id, status: where.id === "draft" ? "DRAFT" : "SENT" } : null) } } as never
  assert.deepEqual(await getTransmission(db, "co1", "inv-1", { config: null }), { state: "DISABLED" })
  assert.deepEqual(await getTransmission(db, "co2", "inv-1", { config: CONFIG }), { state: "DISABLED" })
  assert.deepEqual(await getTransmission(db, "co1", "draft", { config: CONFIG }), { state: "DISABLED" })
  const none = fakeFetch((url) => tokenRoute(url) ?? { status: 200, body: { data: [], has_before: false } }).f
  assert.deepEqual(await getTransmission(db, "co1", "inv-1", { config: CONFIG, fetch: none }), { state: "NOT_SENT" })
  const sent = fakeFetch((url) => tokenRoute(url) ?? (url.endsWith("/invoices/7") ? { status: 200, body: { id: 7, external_id: "inv-1", events: [{ status_code: "fr:203", created_at: "2026-12-16T12:00:00Z" }] } } : { status: 200, body: { data: [{ id: 7, external_id: "inv-1" }], has_before: false } })).f
  const v = await getTransmission(db, "co1", "inv-1", { config: CONFIG, fetch: sent })
  assert.equal(v.state, "SENT"); assert.equal(v.state === "SENT" && v.status?.label, "Mise à disposition du client")
  resetSuperPdpTokenCache()
  const down = (async () => { throw new TypeError("fetch failed") }) as Fetch
  const u = await getTransmission(db, "co1", "inv-1", { config: CONFIG, fetch: down })
  assert.equal(u.state, "UNAVAILABLE")
  assert.deepEqual(await transmitInvoice(db, "co2", "inv-1", { config: CONFIG }), { ok: false, error: "La transmission par plateforme agréée n'est pas activée pour cette société." })
})

test("câblage : refus d'un second dépôt, confirmation avant envoi, carte réservée aux pièces émises, aucun secret journalisé", () => {
  const svc = readFileSync("src/lib/billing/einvoice/transmission.service.ts", "utf8")
  assert.match(svc, /const existing = await findOutgoing\(config, invoiceId/)
  assert.ok(svc.indexOf("findOutgoing(config, invoiceId") < svc.indexOf("sendFacturX("), "recherche avant dépôt")
  const card = readFileSync("src/components/factures/EInvoiceTransmissionCard.tsx", "utf8")
  assert.match(card, /window\.confirm\(/)
  const page = readFileSync("src/app/(dashboard)/factures/[id]/page.tsx", "utf8")
  assert.match(page, /inv\.status !== "DRAFT" && isTransmissionEnabled\(ctx\.companyId\)/)
  const actions = readFileSync("src/lib/actions/einvoice-transmission.actions.ts", "utf8")
  assert.match(actions, /requireBillingAdmin\(\)/)
  const client = readFileSync("src/lib/billing/einvoice/superpdp.client.ts", "utf8")
  assert.doesNotMatch(client, /console\.(log|info|error)\([^)]*(clientSecret|access_token|token)/)
})
