/** Lot PA7 — statuts de l'acheteur (« approuvée » fr:205, « paiement transmis » fr:211) sur une facture reçue par Super PDP. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { declareBuyerStatus, SuperPdpError, type Fetch } from "@/lib/billing/einvoice/superpdp.client"
import { BUYER_STATUS_LABELS, MAX_BUYER_STATUS_PER_RUN, recentBuyerStatusCandidates, syncBuyerStatuses, wantedBuyerStatuses } from "@/lib/billing/einvoice/buyer-status.service"
import { runSuperPdpSync } from "@/lib/billing/einvoice/superpdp-sync.service"
import { NOT_CONNECTED_MESSAGE } from "@/lib/billing/einvoice/transmission.service"

const SESSION = { apiUrl: "https://api.superpdp.tech", accessToken: "tok-societe" }
const session = async () => SESSION
const CTX = { companyId: "co1", userId: "u1" }

function fakeDb(o: { status?: string; paidAt?: Date | null; name?: string | null } = {}) {
  const logs: { data: { detail: string; actorId: string } }[] = []
  const db = {
    supplierInvoice: { findFirst: async ({ where }: { where: { companyId: string } }) => (where.companyId === "co1" ? { id: "si1", status: o.status ?? "VALIDATED", paidAt: o.paidAt ?? null, file: o.name === null ? null : { originalName: o.name ?? "superpdp-42.pdf" } } : null) },
    historyLog: { create: async (q: { data: { detail: string; actorId: string } }) => { logs.push(q); return {} } },
    integrationConnection: { findFirst: async () => null },
  } as never
  return { db, logs }
}

/** Super PDP simulé : facture reçue 42 (événements donnés), enregistre les statuts envoyés. */
function platform(events: { status_code: string; created_at: string }[], posted: { status_code: string }[] = []): Fetch {
  return (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url)
    if (u.endsWith("/v1.beta/invoice_events") && init?.method === "POST") {
      const body = JSON.parse(String(init.body)) as { status_code: string }
      posted.push(body)
      return Response.json({ id: 2, invoice_id: 42, status_code: body.status_code, created_at: "2026-12-17T09:00:00Z" })
    }
    if (u.endsWith("/v1.beta/invoices/42")) return Response.json({ id: 42, direction: "in", events })
    return new Response(null, { status: 404 })
  }) as Fetch
}
const RECEIVED = [{ status_code: "fr:203", created_at: "2026-12-16T12:00:00Z" }]

test("client : statut de l'acheteur envoyé sans détail, refus de la plateforme traduit", async () => {
  const posted: { status_code: string }[] = []
  const e = await declareBuyerStatus(SESSION, 42, "fr:205", platform(RECEIVED, posted))
  assert.equal(e?.statusCode, "fr:205")
  assert.deepEqual(posted, [{ invoice_id: 42, status_code: "fr:205" }])
  const refused = (async () => Response.json({ message: "statut impossible" }, { status: 422 })) as Fetch
  await assert.rejects(declareBuyerStatus(SESSION, 42, "fr:211", refused), (x) => x instanceof SuperPdpError && x.code === "REJECTED" && x.detail === "statut impossible")
})

test("statuts attendus : approuvée à la validation, puis paiement transmis une fois payée ; rien sinon", () => {
  assert.deepEqual(wantedBuyerStatuses({ status: "VALIDATED", paidAt: null }), ["fr:205"])
  assert.deepEqual(wantedBuyerStatuses({ status: "VALIDATED", paidAt: new Date() }), ["fr:205", "fr:211"])
  assert.deepEqual(wantedBuyerStatuses({ status: "PENDING", paidAt: null }), [])
  assert.deepEqual(wantedBuyerStatuses({ status: "REJECTED", paidAt: null }), [], "rejetée ou annulée : rien")
})

test("envoi : statuts manquants seulement, dans l'ordre, tracés ; jamais après un refus", async () => {
  const posted: { status_code: string }[] = []
  const { db, logs } = fakeDb({ paidAt: new Date("2026-12-16") })
  assert.deepEqual(await syncBuyerStatuses(db, CTX, "si1", { session, fetch: platform(RECEIVED, posted) }), { ok: true, sent: ["fr:205", "fr:211"] })
  assert.deepEqual(posted.map((p) => p.status_code), ["fr:205", "fr:211"])
  assert.deepEqual(logs.map((l) => l.data.detail), [BUYER_STATUS_LABELS["fr:205"], BUYER_STATUS_LABELS["fr:211"]])
  assert.equal(logs[0].data.actorId, "u1")

  const again: { status_code: string }[] = []
  const already = [...RECEIVED, { status_code: "fr:205", created_at: "t" }]
  assert.deepEqual(await syncBuyerStatuses(fakeDb({ paidAt: new Date() }).db, CTX, "si1", { session, fetch: platform(already, again) }), { ok: true, sent: ["fr:211"] })
  assert.deepEqual(again.map((p) => p.status_code), ["fr:211"], "approuvée déjà présente : pas renvoyée")

  const none: { status_code: string }[] = []
  const refusedRemote = [...RECEIVED, { status_code: "fr:210", created_at: "t" }]
  assert.deepEqual(await syncBuyerStatuses(fakeDb().db, CTX, "si1", { session, fetch: platform(refusedRemote, none) }), { ok: true, sent: [] })
  assert.equal(none.length, 0)
})

test("rien à envoyer : pièce déposée à la main, facture à valider ou rejetée ; autre société ; compte non connecté", async () => {
  const quiet: { status_code: string }[] = []
  for (const o of [{ name: "scan.pdf" }, { name: null }, { status: "PENDING" }, { status: "REJECTED" }]) {
    assert.deepEqual(await syncBuyerStatuses(fakeDb(o).db, CTX, "si1", { session, fetch: platform(RECEIVED, quiet) }), { ok: true, sent: [] })
  }
  assert.equal(quiet.length, 0)
  assert.deepEqual(await syncBuyerStatuses(fakeDb().db, { companyId: "co2", userId: "u1" }, "si1", { session }), { ok: false, error: "Facture introuvable." })
  assert.deepEqual(await syncBuyerStatuses(fakeDb().db, CTX, "si1", { env: {} }), { ok: false, error: NOT_CONNECTED_MESSAGE })
  const down = (async () => new Response(null, { status: 503 })) as Fetch
  const r = await syncBuyerStatuses(fakeDb().db, CTX, "si1", { session, fetch: down })
  assert.equal(r.ok, false)
})

test("passage du matin : factures reçues récentes, au nom de la personne de référence ; arrêt sur panne ; sauté sans personne", async () => {
  const queries: { where: Record<string, unknown>; take: number }[] = []
  const db = {
    integrationConnection: { findMany: async (q: { where: { status: string } }) => (q.where.status === "ERROR" ? [] : [{ id: "c1", companyId: "co1" }, { id: "c2", companyId: "co2" }, { id: "c3", companyId: "co3" }]) },
    invoice: { findMany: async () => [] },
    supplierInvoice: { findMany: async (q: { where: { companyId: string; [k: string]: unknown }; take: number }) => { queries.push(q); return ({ co1: ["a", "b"], co2: ["x", "y"], co3: ["z"] } as Record<string, string[]>)[q.where.companyId].map((id) => ({ id })) } },
  } as never
  const calls: string[] = []
  const r = await runSuperPdpSync(db, {
    env: { SUPERPDP_CLIENT_ID: "client-test", SUPERPDP_CLIENT_SECRET: "secret-de-test", NEXTAUTH_URL: "https://www.planificatorpro.fr" },
    now: new Date("2026-12-17T07:00:00Z"),
    actor: async (_db, companyId) => (companyId === "co3" ? null : "u1"),
    importInvoices: async () => ({ ok: true, value: { imported: 0, unreadable: 0, failed: 0, remaining: 0, errors: [] } }),
    declare: async () => ({ ok: true, already: true }),
    buyerStatus: async (_db, ctx, id) => {
      calls.push(`${ctx.companyId}:${ctx.userId}:${id}`)
      if (id === "x") return { ok: false, error: "Super PDP ne répond pas pour le moment. Réessayez dans quelques minutes." }
      return { ok: true, sent: ["fr:205"] }
    },
  })
  assert.deepEqual(calls, ["co1:u1:a", "co1:u1:b", "co2:u1:x"], "co2 : arrêt à la panne ; co3 : sans personne de référence, sauté")
  assert.equal(r?.buyerStatuses, 2)
  assert.equal(r?.failures, 1)
  assert.equal(queries.length, 2)
  assert.equal(queries[0].take, MAX_BUYER_STATUS_PER_RUN)
  assert.deepEqual(queries[0].where.file, { originalName: { startsWith: "superpdp-" } })
  assert.equal(queries[0].where.status, "VALIDATED")
  assert.equal(typeof recentBuyerStatusCandidates, "function")
})

test("câblage : envoi au mieux après validation et rapprochement, ligne d'information sur la facture", () => {
  const actions = readFileSync("src/lib/actions/accounting-c5.actions.ts", "utf8")
  assert.match(actions, /if \(done\.ok\) await notifyBuyerStatuses\(ctx, i\.data\)/)
  assert.match(actions, /if \(done\.ok && p\.data\.supplierInvoiceId && !p\.data\.ignore\) await notifyBuyerStatuses\(ctx, p\.data\.supplierInvoiceId\)/)
  assert.match(actions, /try \{ await syncBuyerStatuses\(prisma, ctx, supplierInvoiceId\) \} catch/)
  const page = readFileSync("src/app/(dashboard)/comptabilite/fournisseurs/[id]/page.tsx", "utf8")
  assert.match(page, /buyerStatusView\(prisma, ctx,/)
  const route = readFileSync("src/app/api/cron/superpdp-sync/route.ts", "utf8")
  assert.match(route, /buyerStatuses/)
  assert.doesNotMatch(route, /details/)
})
