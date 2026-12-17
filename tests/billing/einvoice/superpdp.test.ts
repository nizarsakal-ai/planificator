/** Lots PA1-PA2 — plateforme agréée Super PDP : statuts, appels API simulés, suivi et garde-fous (session par société). */
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { currentState, parseEvent, statusLabel } from "@/lib/billing/einvoice/superpdp.core"
import { findOutgoing, getInvoiceEvents, sendFacturX, SuperPdpError, type Fetch } from "@/lib/billing/einvoice/superpdp.client"
import { getTransmission, platformMessage, transmitInvoice, NOT_CONNECTED_MESSAGE } from "@/lib/billing/einvoice/transmission.service"

const SESSION = { apiUrl: "https://api.superpdp.tech", accessToken: "tok-societe" }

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

test("client : jeton de la société, dépôt PDF avec external_id, recherche paginée, événements", async () => {
  const { f, calls } = fakeFetch((url, init) => {
    if (url.includes("/v1.beta/invoices?external_id=inv-1") && init.method === "POST") return { status: 200, body: { id: 42, external_id: "inv-1", created_at: "c", events: [{ status_code: "api:uploaded", created_at: "2026-12-16T10:00:00Z" }] } }
    if (url.includes("direction=out") && !url.includes("ending_before_id")) return { status: 200, body: { data: [{ id: 50, external_id: "autre" }, { id: 49, external_id: "autre2" }], has_before: true } }
    if (url.includes("ending_before_id=49")) return { status: 200, body: { data: [{ id: 42, external_id: "inv-1" }], has_before: false } }
    if (url.endsWith("/v1.beta/invoices/42")) return { status: 200, body: { id: 42, external_id: "inv-1", events: [{ status_code: "fr:202", created_at: "2026-12-16T11:00:00Z" }] } }
    return { status: 404 }
  })
  const sent = await sendFacturX(SESSION, new Uint8Array([37, 80, 68, 70]), "inv-1", f)
  assert.equal(sent.id, 42)
  const post = calls.find((c) => c.init.method === "POST")!
  assert.equal((post.init.headers as Record<string, string>)["Content-Type"], "application/pdf")
  assert.equal((post.init.headers as Record<string, string>).Authorization, "Bearer tok-societe")
  assert.equal((await findOutgoing(SESSION, "inv-1", f))?.id, 42)
  assert.equal((await getInvoiceEvents(SESSION, 42, f)).events[0].statusCode, "fr:202")
  assert.ok(calls.every((c) => c.url.startsWith("https://api.superpdp.tech/")))
})

test("client : erreurs traduites (accès refusé, facture refusée, réseau)", async () => {
  await assert.rejects(sendFacturX(SESSION, new Uint8Array(), "x", fakeFetch(() => ({ status: 401 })).f), (e: unknown) => e instanceof SuperPdpError && e.code === "AUTH")
  const rejected = fakeFetch(() => ({ status: 400, body: { message: "destination absente de l'annuaire" } })).f
  await assert.rejects(sendFacturX(SESSION, new Uint8Array(), "x", rejected), (e: unknown) => e instanceof SuperPdpError && e.code === "REJECTED" && e.detail === "destination absente de l'annuaire")
  const down = (async () => { throw new TypeError("fetch failed") }) as Fetch
  await assert.rejects(findOutgoing(SESSION, "x", down), (e: unknown) => e instanceof SuperPdpError && e.code === "NETWORK")
  assert.match(platformMessage(new SuperPdpError("AUTH", 401)), /reconnectez/)
  assert.match(platformMessage(new SuperPdpError("REJECTED", 400, "motif")), /motif/)
  assert.doesNotMatch(platformMessage(new SuperPdpError("AUTH", 401)), /tok-societe/)
})

test("service : sans application déclarée = désactivé ; non connectée = invitation ; brouillon exclu ; suivi lu", async () => {
  const db = {
    invoice: { findFirst: async ({ where }: { where: { id: string; companyId: string } }) => (where.companyId === "co1" ? { id: where.id, status: where.id === "draft" ? "DRAFT" : "SENT", client: { siret: null } } : null) },
    invoiceDocumentSnapshot: { findFirst: async () => null },
    integrationConnection: { findFirst: async () => null },
  } as never
  const noApp = { NEXTAUTH_URL: "https://www.planificatorpro.fr" }
  const app = { ...noApp, SUPERPDP_CLIENT_ID: "app-id", SUPERPDP_CLIENT_SECRET: "app-secret-123" }
  assert.deepEqual(await getTransmission(db, "co1", "inv-1", { env: noApp }), { state: "DISABLED" })
  assert.deepEqual(await getTransmission(db, "co1", "inv-1", { env: app }), { state: "NOT_CONNECTED" })
  assert.deepEqual(await getTransmission(db, "co1", "draft", { env: app }), { state: "DISABLED" })
  assert.deepEqual(await getTransmission(db, "co2", "inv-1", { env: app }), { state: "DISABLED" })
  assert.deepEqual(await transmitInvoice(db, "co1", "inv-1", { env: app }), { ok: false, error: NOT_CONNECTED_MESSAGE })
  const session = async () => SESSION
  const none = fakeFetch(() => ({ status: 200, body: { data: [], has_before: false } })).f
  assert.deepEqual(await getTransmission(db, "co1", "inv-1", { session, fetch: none }), { state: "NOT_SENT", directory: "NO_SIREN" })
  const sent = fakeFetch((url) => (url.endsWith("/invoices/7") ? { status: 200, body: { id: 7, external_id: "inv-1", events: [{ status_code: "fr:203", created_at: "2026-12-16T12:00:00Z" }] } } : { status: 200, body: { data: [{ id: 7, external_id: "inv-1" }], has_before: false } })).f
  const v = await getTransmission(db, "co1", "inv-1", { session, fetch: sent })
  assert.equal(v.state, "SENT"); assert.equal(v.state === "SENT" && v.status?.label, "Mise à disposition du client")
  const down = (async () => { throw new TypeError("fetch failed") }) as Fetch
  assert.equal((await getTransmission(db, "co1", "inv-1", { session, fetch: down })).state, "UNAVAILABLE")
})

test("câblage : refus d'un second dépôt, confirmation avant envoi, carte réservée aux pièces émises, aucun secret journalisé", () => {
  const svc = readFileSync("src/lib/billing/einvoice/transmission.service.ts", "utf8")
  assert.match(svc, /const existing = await findOutgoing\(s, invoiceId/)
  assert.ok(svc.indexOf("findOutgoing(s, invoiceId") < svc.indexOf("sendFacturX("), "recherche avant dépôt")
  const card = readFileSync("src/components/factures/EInvoiceTransmissionCard.tsx", "utf8")
  assert.match(card, /window\.confirm\(/)
  const page = readFileSync("src/app/(dashboard)/factures/[id]/page.tsx", "utf8")
  assert.match(page, /inv\.status !== "DRAFT" && einvoiceAvailability !== "UNAVAILABLE"/)
  const actions = readFileSync("src/lib/actions/einvoice-transmission.actions.ts", "utf8")
  assert.match(actions, /requireBillingAdmin\(\)/)
  for (const f of ["src/lib/billing/einvoice/superpdp.client.ts", "src/lib/billing/einvoice/superpdp-oauth.ts", "src/lib/billing/einvoice/transmission.service.ts"]) {
    assert.doesNotMatch(readFileSync(f, "utf8"), /console\.(log|info|error|warn)\([^)]*(clientSecret|accessToken|refreshToken|access_token|refresh_token|verifier|state\b)/)
  }
})
