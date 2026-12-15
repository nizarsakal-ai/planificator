/**
 * Heures RH, lot 28 sur une base PostgreSQL JETABLE, jeu SYNTHÉTIQUE : liste des signatures de la société (filtre,
 * compteurs, état « à refaire », dernière relance), relance (24 heures, attente seulement, isolation, salarié inactif).
 * Exécution : TEST_PG_ADMIN_URL=... sh tests/billing/pg/with-disposable-db.sh hr_lot28 npm run test:hr-lot28:pg
 */
import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import { PrismaClient } from "@prisma/client"
import { STAFF_ERRORS } from "@/lib/hr-hours/staff.core"
import * as svc from "@/lib/hr-hours/staff.service"

const db = new PrismaClient()
const ADMIN = { companyId: "coA", userId: "uA" }
const ADMIN_B = { companyId: "coB", userId: "uB" }
const LEO = { companyId: "coA", userId: "uL", employeeId: "eL" }
const T0 = new Date("2026-12-10T09:00:00Z")
const H = 3600 * 1000
const ok = <T>(r: { ok: true; value: T } | { ok: false; error: string }): T => { assert.ok(r.ok, r.ok ? "" : r.error); return (r as { ok: true; value: T }).value }
const refused = (r: { ok: boolean; error?: string }, error: string) => assert.deepEqual(r, { ok: false, error })
let att = "", ctr = "", inés = ""

before(async () => {
  for (const q of [
    `INSERT INTO companies(id,name,slug,"updatedAt") VALUES ('coA','A','a',now()),('coB','B','b',now())`,
    `INSERT INTO users(id,email,password,"updatedAt") VALUES ('uA','a@x.test','x',now()),('uL','l@x.test','x',now()),('uI','i@x.test','x',now()),('uB','b@x.test','x',now())`,
    `INSERT INTO employees(id,"userId","companyId","firstName","lastName",role,active,"createdAt","updatedAt") VALUES
      ('eA','uA','coA','Ana','Martin','ADMIN',true,now(),now()),('eL','uL','coA','Léo','Petit','EMPLOYEE',true,now(),now()),
      ('eI','uI','coA','Inès','Roy','EMPLOYEE',true,now(),now()),('eB','uB','coB','Bob','Durand','ADMIN',true,now(),now())`,
    `INSERT INTO employee_contracts(id,"companyId","employeeId",type,"startDate","weeklyMinutes","createdById","updatedAt") VALUES
      ('cL','coA','eL','CDI','2026-02-02',2100,'uA',now()),('cI','coA','eI','CDD','2026-03-02',1820,'uA',now()),('cA','coA','eA','CDI','2026-01-05',2100,'uA',now())`,
  ]) await db.$executeRawUnsafe(q)
  att = ok(await svc.requestSignature(db, ADMIN, "cL", { kind: "ATTESTATION", title: "Remise de matériel", body: "Je reconnais avoir reçu un casque." })).id
  ctr = ok(await svc.requestSignature(db, ADMIN, "cL", { kind: "CONTRACT", title: "", body: "" })).id
  inés = ok(await svc.requestSignature(db, ADMIN, "cI", { kind: "CONTRACT", title: "", body: "" })).id
})
after(async () => { await db.$disconnect() })

describe("relance", () => {
  it("notifie le salarié, sans contenu du document, et laisse une trace au journal", async () => {
    ok(await svc.remindSignature(db, ADMIN, att, T0))
    const notes = await db.notification.findMany({ where: { userId: "uL", title: "Rappel : document à signer" }, select: { message: true, link: true, companyId: true } })
    assert.equal(notes.length, 1)
    assert.equal(notes[0].link, "/mon-contrat")
    assert.equal(notes[0].companyId, "coA")
    assert.doesNotMatch(notes[0].message, /casque|Remise/)
    const log = await db.historyLog.findMany({ where: { entityId: att, detail: "Relance envoyée au salarié pour un document à signer." } })
    assert.equal(log.length, 1)
  })
  it("une seule relance par 24 heures et par document ; un autre document peut être relancé", async () => {
    refused(await svc.remindSignature(db, ADMIN, att, new Date(T0.getTime() + 23 * H)), STAFF_ERRORS.reminderTooSoon)
    ok(await svc.remindSignature(db, ADMIN, ctr, new Date(T0.getTime() + 1 * H)))
    ok(await svc.remindSignature(db, ADMIN, att, new Date(T0.getTime() + 24 * H)))
  })
  it("refus : autre société, document inconnu, document déjà signé, salarié inactif, document adressé à soi", async () => {
    refused(await svc.remindSignature(db, ADMIN_B, inés, T0), STAFF_ERRORS.request)
    refused(await svc.remindSignature(db, ADMIN, "inconnu", T0), STAFF_ERRORS.request)
    ok(await svc.signMine(db, LEO, att, { name: "Léo Petit", accept: true }, T0))
    refused(await svc.remindSignature(db, ADMIN, att, new Date(T0.getTime() + 72 * H)), STAFF_ERRORS.notPending)
    await db.employee.update({ where: { id: "eI" }, data: { active: false } })
    refused(await svc.remindSignature(db, ADMIN, inés, T0), STAFF_ERRORS.employee)
    await db.employee.update({ where: { id: "eI" }, data: { active: true } })
    const mine = ok(await svc.requestSignature(db, ADMIN, "cA", { kind: "CONTRACT", title: "", body: "" })).id
    refused(await svc.remindSignature(db, ADMIN, mine, T0), STAFF_ERRORS.reminderSelf)
    ok(await svc.withdrawSignature(db, ADMIN, mine))
  })
})

describe("liste de la société", () => {
  it("toutes les demandes, les plus récentes d'abord, avec compteurs et dernière relance", async () => {
    const v = await svc.listCompanySignatures(db, "coA", null)
    assert.deepEqual(v.counts, { PENDING: 2, SIGNED: 1, DECLINED: 0, WITHDRAWN: 1 })
    assert.equal(v.rows.length, 4)
    const byId = new Map(v.rows.map((r) => [r.id, r]))
    assert.equal(byId.get(att)?.state, "SIGNED")
    assert.equal(byId.get(att)?.lastReminderAt, null) // plus en attente : la relance n'est plus lue
    assert.equal(byId.get(ctr)?.lastReminderAt?.toISOString(), new Date(T0.getTime() + 1 * H).toISOString())
    assert.equal(byId.get(inés)?.employee, "Roy Inès")
  })
  it("filtre par état ; contrat modifié après signature : « à refaire »", async () => {
    const pending = await svc.listCompanySignatures(db, "coA", "PENDING")
    assert.deepEqual(new Set(pending.rows.map((r) => r.id)), new Set([ctr, inés]))
    assert.equal(pending.counts.SIGNED, 1) // les compteurs restent ceux de toute la société
    ok(await svc.signMine(db, LEO, ctr, { name: "Léo Petit", accept: true }, T0))
    await db.employeeContract.update({ where: { id: "cL" }, data: { weeklyMinutes: 2340 } })
    const signed = await svc.listCompanySignatures(db, "coA", "SIGNED")
    const states = new Map(signed.rows.map((r) => [r.id, r.state]))
    assert.equal(states.get(ctr), "OUTDATED")
    assert.equal(states.get(att), "SIGNED")
  })
  it("isolation : une société ne voit que ses demandes", async () => {
    const b = await svc.listCompanySignatures(db, "coB", null)
    assert.deepEqual([b.rows.length, b.counts.PENDING], [0, 0])
  })
})
