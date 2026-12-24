/** Lots PA9, PA11, PA12 et PA13 — notifications du passage du matin (factures reçues, autorisation expirée), e-mail de reconnexion. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { IMPORTED_TITLE, RECONNECT_TITLE, alertRecipients, delegatedInvoiceRecipients, importedRecipients, importedMessage, notifyImported, notifyReconnect } from "@/lib/billing/einvoice/superpdp-notify.service"
import { runSuperPdpSync } from "@/lib/billing/einvoice/superpdp-sync.service"

const ENV = { SUPERPDP_CLIENT_ID: "client-test", SUPERPDP_CLIENT_SECRET: "secret-de-test", NEXTAUTH_URL: "https://www.planificatorpro.fr" }
const NOW = new Date("2026-12-17T07:00:00Z")
type Notif = { userId: string; companyId: string; type: string; title: string; message: string; link: string }

type Admins = Record<string, { users?: string[]; profiles?: string[]; grants?: { userId: string; role: string; moduleKey: string }[] }>

function fakeDb(o: { active?: { id: string; companyId: string }[]; broken?: { id: string; companyId: string }[]; recent?: boolean | string[]; admins?: Admins; grantsFail?: boolean } = {}) {
  const created: Notif[] = []
  const recentQueries: unknown[] = []
  const adminQueries: unknown[] = []
  const db = {
    user: {
      findMany: async (q: { where: { companyId: string } }) => { adminQueries.push(q); return (o.admins?.[q.where.companyId]?.users ?? []).map((id) => ({ id })) },
      findUnique: async (q: { where: { id: string } }) => (q.where.id === "sans-adresse" ? { email: "" } : { email: `${q.where.id}@exemple.test` }),
    },
    company: { findUnique: async (q: { where: { id: string } }) => ({ name: `Société ${q.where.id}` }) },
    employee: { findMany: async (q: { where: { companyId: string } }) => { adminQueries.push(q); return (o.admins?.[q.where.companyId]?.profiles ?? []).map((userId) => ({ userId })) } },
    employeeModuleGrant: { findMany: async (q: { where: { companyId: string } }) => {
      adminQueries.push(q)
      if (o.grantsFail) throw new Error("table absente")
      return (o.admins?.[q.where.companyId]?.grants ?? []).map((g) => ({ moduleKey: g.moduleKey, employee: { userId: g.userId, role: g.role } }))
    } },
    integrationConnection: { findMany: async (q: { where: { status: string } }) => (q.where.status === "ERROR" ? o.broken ?? [] : o.active ?? []) },
    invoice: { findMany: async () => [] },
    supplierInvoice: { findMany: async () => [] },
    notification: {
      create: async ({ data }: { data: Notif }) => { created.push(data); return {} },
      findFirst: async (q: { where: { userId: string } }) => {
        recentQueries.push(q)
        return o.recent === true || (Array.isArray(o.recent) && o.recent.includes(q.where.userId)) ? { id: "n0" } : null
      },
    },
  } as never
  return { db, created, recentQueries, adminQueries }
}

test("messages : singulier et pluriel ; rien à notifier sans facture importée", async () => {
  assert.equal(importedMessage(1), "1 facture fournisseur reçue par la plateforme est à valider.")
  assert.equal(importedMessage(3), "3 factures fournisseurs reçues par la plateforme sont à valider.")
  const { db, created } = fakeDb()
  assert.equal(await notifyImported(db, "co1", ["u1"], 0), 0)
  assert.equal(created.length, 0)
  assert.equal(await notifyImported(db, "co1", ["u1"], 2), 1)
  assert.deepEqual(created, [{ userId: "u1", companyId: "co1", type: "AUTOMATION", title: IMPORTED_TITLE, message: importedMessage(2), link: "/comptabilite/fournisseurs" }])
})

test("reconnexion : alerte vers les paramètres de facturation, pas répétée dans la semaine", async () => {
  const fresh = fakeDb()
  assert.deepEqual(await notifyReconnect(fresh.db, "co1", ["u1"], NOW), { alerts: 1, emails: 0 })
  assert.equal(fresh.created[0].title, RECONNECT_TITLE)
  assert.equal(fresh.created[0].link, "/factures/parametres")
  const q = fresh.recentQueries[0] as { where: { createdAt: { gte: Date } } }
  assert.equal(q.where.createdAt.gte.toISOString(), "2026-12-10T07:00:00.000Z")
  const again = fakeDb({ recent: true })
  assert.deepEqual(await notifyReconnect(again.db, "co1", ["u1"], NOW), { alerts: 0, emails: 0 })
  assert.equal(again.created.length, 0)
})

test("destinataires : personne de référence d'abord, puis administrateurs du compte et des fiches, sans doublon", async () => {
  const { db, adminQueries } = fakeDb({ admins: { co1: { users: ["admin-a", "u-ref"], profiles: ["admin-b", "admin-a"] } } })
  assert.deepEqual(await alertRecipients(db, "co1", "u-ref"), ["u-ref", "admin-a", "admin-b"])
  assert.deepEqual(await alertRecipients(db, "co1", null), ["admin-a", "u-ref", "admin-b"])
  assert.deepEqual(await alertRecipients(db, "co2", null), [])
  const [users, profiles] = adminQueries as { where: Record<string, unknown> }[]
  assert.deepEqual(users.where, { companyId: "co1", active: true, role: { in: ["ADMIN", "SUPER_ADMIN"] }, company: { active: true } })
  assert.deepEqual(profiles.where, { companyId: "co1", active: true, role: "ADMIN", user: { active: true }, company: { active: true } })
})

test("accès délégués (lot PA12) : coche Comptabilité ou Factures fournisseurs, fiche et compte actifs, sans doublon", async () => {
  const { db, adminQueries } = fakeDb({ admins: { co1: {
    users: ["admin-a"],
    grants: [
      { userId: "ines", role: "EMPLOYEE", moduleKey: "factures-fournisseurs" },
      { userId: "ines", role: "EMPLOYEE", moduleKey: "comptabilite" },
      { userId: "chef", role: "TEAM_LEADER", moduleKey: "comptabilite" },
      { userId: "admin-a", role: "EMPLOYEE", moduleKey: "comptabilite" },
      { userId: "ancien-role", role: "ADMIN", moduleKey: "comptabilite" },
    ],
  } } })
  assert.deepEqual(await delegatedInvoiceRecipients(db, "co1"), ["ines", "chef", "admin-a"], "un rôle qui ne peut pas détenir de coche est ignoré")
  const q = adminQueries[0] as { where: Record<string, unknown> }
  assert.deepEqual(q.where, {
    companyId: "co1", moduleKey: { in: ["comptabilite", "factures-fournisseurs"] },
    employee: { active: true, role: { in: ["EMPLOYEE", "TEAM_LEADER"] }, user: { active: true }, company: { active: true } },
  })
  assert.deepEqual(await importedRecipients(db, "co1", "u-ref"), ["u-ref", "admin-a", "ines", "chef"])
  assert.deepEqual(await delegatedInvoiceRecipients(fakeDb({ grantsFail: true }).db, "co1"), [], "lecture impossible : personne de plus, rien de cassé")
})

test("reconnexion : chaque destinataire au plus une fois par semaine", async () => {
  const { db, created } = fakeDb({ recent: ["admin-a"] })
  assert.deepEqual(await notifyReconnect(db, "co1", ["u-ref", "admin-a", "admin-b"], NOW), { alerts: 2, emails: 0 })
  assert.deepEqual(created.map((n) => n.userId), ["u-ref", "admin-b"])
})

test("e-mail de reconnexion (lot PA13) : même rythme que la notification, sans adresse rien, refus d'envoi sans blocage", async () => {
  const { db, created } = fakeDb({ recent: ["admin-a"] })
  const sent: { to: string; companyName: string }[] = []
  const mailer = async (m: { to: string; companyName: string }) => { if (m.to.startsWith("refus")) throw new Error("RESEND_validation_error"); sent.push(m) }
  const r = await notifyReconnect(db, "co1", ["u-ref", "admin-a", "sans-adresse", "refus", "admin-b"], NOW, mailer)
  assert.deepEqual(r, { alerts: 4, emails: 2 })
  assert.deepEqual(created.map((n) => n.userId), ["u-ref", "sans-adresse", "refus", "admin-b"], "la notification est créée même si l'e-mail échoue")
  assert.deepEqual(sent, [{ to: "u-ref@exemple.test", companyName: "Société co1" }, { to: "admin-b@exemple.test", companyName: "Société co1" }])
})

test("passage du matin : factures importées notifiées ; autorisation expirée signalée, y compris sans personne de référence", async () => {
  const { db, created } = fakeDb({
    active: [{ id: "c1", companyId: "co1" }, { id: "c2", companyId: "co2" }], broken: [{ id: "c3", companyId: "co3" }, { id: "c4", companyId: "co4" }],
    admins: { co1: { users: ["admin-1"], grants: [{ userId: "compta-1", role: "EMPLOYEE", moduleKey: "factures-fournisseurs" }] }, co4: { profiles: ["admin-4"], grants: [{ userId: "compta-4", role: "EMPLOYEE", moduleKey: "comptabilite" }] } },
  })
  const mails: string[] = []
  const r = await runSuperPdpSync(db, {
    env: ENV, now: NOW,
    actor: async (_db, companyId) => (companyId === "co4" ? null : `u-${companyId}`),
    importInvoices: async (_db, ctx) => ({ ok: true, value: { imported: ctx.companyId === "co1" ? 2 : 0, unreadable: 0, failed: 0, remaining: 0, errors: [] } }),
    declare: async () => ({ ok: true, already: true }),
    mailer: async (m) => { mails.push(m.to) },
  })
  assert.deepEqual(mails, ["u-co3@exemple.test", "admin-4@exemple.test"], "e-mail de reconnexion seulement, jamais pour les factures reçues")
  assert.equal(r?.emails, 2)
  assert.deepEqual(created.map((n) => `${n.companyId}:${n.userId}:${n.title}`), [
    `co1:u-co1:${IMPORTED_TITLE}`, `co1:admin-1:${IMPORTED_TITLE}`, `co1:compta-1:${IMPORTED_TITLE}`, `co3:u-co3:${RECONNECT_TITLE}`, `co4:admin-4:${RECONNECT_TITLE}`,
  ], "co2 : rien d'importé ; co4 : personne de référence sans accès, l'administrateur est prévenu ; accès délégué : factures reçues seulement")
  assert.equal(r?.alerts, 5)
  assert.equal(r?.failures, 0)
})

test("câblage : e-mail seulement par l'expéditeur fourni (Resend chargé par la tâche), totaux dans la réponse", () => {
  const svc = readFileSync("src/lib/billing/einvoice/superpdp-notify.service.ts", "utf8")
  assert.doesNotMatch(svc, /resend|@\/lib\/email/i, "le service de notification n'envoie rien lui-même")
  const sync = readFileSync("src/lib/billing/einvoice/superpdp-sync.service.ts", "utf8")
  assert.match(sync, /import\("@\/lib\/email"\)\)\.sendSuperPdpReconnectEmail/)
  const mail = readFileSync("src/lib/email.ts", "utf8")
  const body = mail.slice(mail.indexOf("export async function sendSuperPdpReconnectEmail"), mail.indexOf("function escapeHtml"))
  assert.match(body, /escapeHtml\(companyName\)/)
  assert.doesNotMatch(body, /token|secret|status/i, "ni jeton ni code technique dans l'e-mail")
  const route = readFileSync("src/app/api/cron/superpdp-sync/route.ts", "utf8")
  assert.match(route, /alerts, emails, failures/)
  assert.doesNotMatch(route, /details/)
})

test("e-mail de reconnexion : adresse choisie dans Paramètres, un seul e-mail, toutes les notifications", async () => {
  const { db, created } = fakeDb()
  Object.assign(db, { companySettings: { findUnique: async () => ({ notificationEmail: "contact@exemple.test" }) } })
  const sent: string[] = []
  assert.deepEqual(await notifyReconnect(db, "co1", ["sans-adresse", "admin-a", "admin-b"], NOW, async (m) => { sent.push(m.to) }), { alerts: 3, emails: 1 })
  assert.deepEqual(sent, ["contact@exemple.test"])
  assert.equal(created.length, 3)
})
