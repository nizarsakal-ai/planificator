/** Lot PA5 — passage quotidien Super PDP : factures reçues et encaissements à déclarer, pour chaque société connectée. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { COLLECT_WINDOW_DAYS, MAX_COLLECT_PER_RUN, receptionActor, runSuperPdpSync } from "@/lib/billing/einvoice/superpdp-sync.service"
import { NOT_CONNECTED_MESSAGE } from "@/lib/billing/einvoice/transmission.service"

const ENV = { SUPERPDP_CLIENT_ID: "client-test", SUPERPDP_CLIENT_SECRET: "secret-de-test", NEXTAUTH_URL: "https://www.planificatorpro.fr" }
const NOW = new Date("2026-12-17T07:00:00Z")
const REPORT = { imported: 2, unreadable: 1, failed: 0, remaining: 0, errors: [] }

function fakeDb(o: { companies?: { id: string; companyId: string }[]; paid?: Record<string, string[]>; received?: Record<string, string[]> } = {}) {
  const invoiceQueries: unknown[] = []
  const connectionQueries: unknown[] = []
  const db = {
    integrationConnection: { findMany: async (q: { where: { status: string } }) => { if (q.where.status === "ERROR") return []; connectionQueries.push(q); return o.companies ?? [{ id: "c1", companyId: "co1" }, { id: "c2", companyId: "co2" }] } },
    notification: { create: async () => ({}), findFirst: async () => null },
    invoice: {
      findMany: async (q: { where: { companyId: string } }) => { invoiceQueries.push(q); return (o.paid?.[q.where.companyId] ?? []).map((id) => ({ id })) },
    },
    supplierInvoice: { findMany: async (q: { where: { companyId: string } }) => (o.received?.[q.where.companyId] ?? []).map((id) => ({ id })) },
  } as never
  return { db, invoiceQueries, connectionQueries }
}

test("sans application Super PDP déclarée : rien n'est fait", async () => {
  const { db, connectionQueries } = fakeDb()
  assert.equal(await runSuperPdpSync(db, { env: {}, now: NOW }), null)
  assert.equal(connectionQueries.length, 0)
})

test("chaque société connectée : factures reçues importées au nom de la personne qui a connecté le compte", async () => {
  const { db, connectionQueries } = fakeDb()
  const calls: unknown[] = []
  const r = await runSuperPdpSync(db, {
    env: ENV, now: NOW,
    actor: async (_db, companyId) => (companyId === "co1" ? "u1" : null),
    importInvoices: async (_db, ctx) => { calls.push(ctx); return { ok: true, value: REPORT } },
    declare: async () => ({ ok: true, already: false }),
  })
  assert.deepEqual(calls, [{ companyId: "co1", userId: "u1" }])
  assert.equal(r?.companies, 2)
  assert.equal(r?.imported, 2)
  assert.equal(r?.details[1].receptionSkipped, true, "personne sans accès : réception sautée, le bouton reste disponible")
  const where = (connectionQueries[0] as { where: Record<string, unknown> }).where
  assert.deepEqual(where, { connectorType: "superpdp", status: "ACTIVE", credentialStatus: "ACTIVE", company: { active: true } })
})

test("encaissement : factures soldées récemment examinées, plafonnées ; « pas transmise » n'est pas un échec ; panne = arrêt pour la société", async () => {
  const { db, invoiceQueries } = fakeDb({ paid: { co1: ["a", "b", "c"], co2: ["x", "y"] } })
  const declared: string[] = []
  const r = await runSuperPdpSync(db, {
    env: ENV, now: NOW,
    actor: async () => null,
    declare: async (_db, companyId, id) => {
      declared.push(`${companyId}:${id}`)
      if (id === "a") return { ok: true, already: false }
      if (id === "b") return { ok: true, already: true }
      if (id === "c") return { ok: false, error: "Cette facture n'a pas été transmise par la plateforme." }
      return { ok: false, error: "Super PDP ne répond pas pour le moment. Réessayez dans quelques minutes." }
    },
  })
  assert.deepEqual(declared, ["co1:a", "co1:b", "co1:c", "co2:x"], "co2 : arrêt après la panne, sans y revenir")
  assert.equal(r?.declared, 1)
  assert.equal(r?.failures, 1)
  const q = invoiceQueries[0] as { where: { status: string; kind: { in: string[] }; paidAt: { gte: Date } }; take: number }
  assert.equal(q.where.status, "PAID")
  assert.deepEqual(q.where.kind.in, ["INVOICE", "DEPOSIT"], "lot PA14 : factures d'acompte comprises, jamais les avoirs")
  assert.equal(q.where.paidAt.gte.getTime(), NOW.getTime() - COLLECT_WINDOW_DAYS * 86_400_000)
  assert.equal(q.take, MAX_COLLECT_PER_RUN)
})

test("une société en échec n'empêche pas les suivantes", async () => {
  const { db } = fakeDb({ paid: { co2: ["z"] } })
  const r = await runSuperPdpSync(db, {
    env: ENV, now: NOW,
    actor: async (_db, companyId) => { if (companyId === "co1") throw new Error("boom"); return "u2" },
    importInvoices: async () => ({ ok: false, error: NOT_CONNECTED_MESSAGE }),
    declare: async () => ({ ok: true, already: false }),
  })
  assert.equal(r?.companies, 2)
  assert.equal(r?.declared, 1)
  assert.equal(r?.failures, 2)
})

test("personne de référence : auteur de la première autorisation, seulement s'il a toujours accès", async () => {
  const mk = (allowed: boolean, found = true) => ({
    integrationCredentialVersion: { findFirst: async (q: { orderBy: unknown }) => { assert.deepEqual(q.orderBy, { createdAt: "asc" }); return found ? { createdById: "u1" } : null } },
    $transaction: async () => { if (!allowed) throw new Error("ACCESS_REVOKED") },
  }) as never
  assert.equal(await receptionActor(mk(true), "co1", "c1"), "u1")
  assert.equal(await receptionActor(mk(false), "co1", "c1"), null)
  assert.equal(await receptionActor(mk(true, false), "co1", "c1"), null)
})

test("câblage : tâche quotidienne protégée par CRON_SECRET, inactive sans application, réponse sans détail par société", () => {
  const vercel = JSON.parse(readFileSync("vercel.json", "utf8")) as { crons: { path: string; schedule: string }[] }
  assert.ok(vercel.crons.some((c) => c.path === "/api/cron/superpdp-sync" && c.schedule === "0 7 * * *"))
  const route = readFileSync("src/app/api/cron/superpdp-sync/route.ts", "utf8")
  assert.match(route, /assertCronBearerAuth\(req\)/)
  assert.match(route, /if \(!report\) return new NextResponse\(null, \{ status: 404 \}\)/)
  assert.doesNotMatch(route, /details/)
})
