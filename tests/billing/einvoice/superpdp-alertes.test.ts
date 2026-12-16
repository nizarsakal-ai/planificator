/** Lot PA9 — notifications du passage du matin : factures reçues à valider, autorisation Super PDP expirée. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { IMPORTED_TITLE, RECONNECT_TITLE, importedMessage, notifyImported, notifyReconnect } from "@/lib/billing/einvoice/superpdp-notify.service"
import { runSuperPdpSync } from "@/lib/billing/einvoice/superpdp-sync.service"

const ENV = { SUPERPDP_CLIENT_ID: "client-test", SUPERPDP_CLIENT_SECRET: "secret-de-test", NEXTAUTH_URL: "https://www.planificatorpro.fr" }
const NOW = new Date("2026-12-17T07:00:00Z")
type Notif = { userId: string; companyId: string; type: string; title: string; message: string; link: string }

function fakeDb(o: { active?: { id: string; companyId: string }[]; broken?: { id: string; companyId: string }[]; recent?: boolean } = {}) {
  const created: Notif[] = []
  const recentQueries: unknown[] = []
  const db = {
    integrationConnection: { findMany: async (q: { where: { status: string } }) => (q.where.status === "ERROR" ? o.broken ?? [] : o.active ?? []) },
    invoice: { findMany: async () => [] },
    supplierInvoice: { findMany: async () => [] },
    notification: {
      create: async ({ data }: { data: Notif }) => { created.push(data); return {} },
      findFirst: async (q: unknown) => { recentQueries.push(q); return o.recent ? { id: "n0" } : null },
    },
  } as never
  return { db, created, recentQueries }
}

test("messages : singulier et pluriel ; rien à notifier sans facture importée", async () => {
  assert.equal(importedMessage(1), "1 facture fournisseur reçue par la plateforme est à valider.")
  assert.equal(importedMessage(3), "3 factures fournisseurs reçues par la plateforme sont à valider.")
  const { db, created } = fakeDb()
  await notifyImported(db, "co1", "u1", 0)
  assert.equal(created.length, 0)
  await notifyImported(db, "co1", "u1", 2)
  assert.deepEqual(created, [{ userId: "u1", companyId: "co1", type: "AUTOMATION", title: IMPORTED_TITLE, message: importedMessage(2), link: "/comptabilite/fournisseurs" }])
})

test("reconnexion : alerte vers les paramètres de facturation, pas répétée dans la semaine", async () => {
  const fresh = fakeDb()
  assert.equal(await notifyReconnect(fresh.db, "co1", "u1", NOW), true)
  assert.equal(fresh.created[0].title, RECONNECT_TITLE)
  assert.equal(fresh.created[0].link, "/factures/parametres")
  const q = fresh.recentQueries[0] as { where: { createdAt: { gte: Date } } }
  assert.equal(q.where.createdAt.gte.toISOString(), "2026-12-10T07:00:00.000Z")
  const again = fakeDb({ recent: true })
  assert.equal(await notifyReconnect(again.db, "co1", "u1", NOW), false)
  assert.equal(again.created.length, 0)
})

test("passage du matin : factures importées notifiées ; autorisation expirée signalée à la personne de référence", async () => {
  const { db, created } = fakeDb({ active: [{ id: "c1", companyId: "co1" }, { id: "c2", companyId: "co2" }], broken: [{ id: "c3", companyId: "co3" }, { id: "c4", companyId: "co4" }] })
  const r = await runSuperPdpSync(db, {
    env: ENV, now: NOW,
    actor: async (_db, companyId) => (companyId === "co4" ? null : `u-${companyId}`),
    importInvoices: async (_db, ctx) => ({ ok: true, value: { imported: ctx.companyId === "co1" ? 2 : 0, unreadable: 0, failed: 0, remaining: 0, errors: [] } }),
    declare: async () => ({ ok: true, already: true }),
  })
  assert.deepEqual(created.map((n) => `${n.companyId}:${n.userId}:${n.title}`), [`co1:u-co1:${IMPORTED_TITLE}`, `co3:u-co3:${RECONNECT_TITLE}`], "co2 : rien d'importé ; co4 : personne de référence sans accès")
  assert.equal(r?.alerts, 2)
  assert.equal(r?.failures, 0)
})

test("câblage : notifications internes seulement, totaux dans la réponse de la tâche", () => {
  const svc = readFileSync("src/lib/billing/einvoice/superpdp-notify.service.ts", "utf8")
  assert.doesNotMatch(svc, /resend|sendMail|sendEmail/i)
  const route = readFileSync("src/app/api/cron/superpdp-sync/route.ts", "utf8")
  assert.match(route, /alerts/)
  assert.doesNotMatch(route, /details/)
})
