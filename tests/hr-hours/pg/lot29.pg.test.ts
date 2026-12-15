/**
 * Heures RH, lot 29 sur une base PostgreSQL JETABLE, jeu SYNTHÉTIQUE : date limite enregistrée et contrôlée avec le
 * fuseau de la société, signature et relance refusées après le délai (refus permis), renvoi qui retire la demande expirée,
 * état « délai dépassé » dans la liste de la société.
 * Exécution : TEST_PG_ADMIN_URL=... sh tests/billing/pg/with-disposable-db.sh hr_lot29 npm run test:hr-lot29:pg
 */
import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import { PrismaClient } from "@prisma/client"
import { STAFF_ERRORS } from "@/lib/hr-hours/staff.core"
import * as svc from "@/lib/hr-hours/staff.service"

const db = new PrismaClient()
const ADMIN = { companyId: "coA", userId: "uA" }
const LEO = { companyId: "coA", userId: "uL", employeeId: "eL" }
// 10/12/2026 23 h 30 à Paris = 22 h 30 UTC ; le 11 à Paris commence à 23 h UTC.
const D10 = new Date("2026-12-10T22:30:00Z")
const D11 = new Date("2026-12-10T23:30:00Z")
const ok = <T>(r: { ok: true; value: T } | { ok: false; error: string }): T => { assert.ok(r.ok, r.ok ? "" : r.error); return (r as { ok: true; value: T }).value }
const refused = (r: { ok: boolean; error?: string }, error: string) => assert.deepEqual(r, { ok: false, error })
let ctr = "", att = ""

before(async () => {
  for (const q of [
    `INSERT INTO companies(id,name,slug,"updatedAt") VALUES ('coA','A','a',now())`,
    `INSERT INTO company_settings(id,"companyId",timezone) VALUES ('csA','coA','Europe/Paris')`,
    `INSERT INTO users(id,email,password,"updatedAt") VALUES ('uA','a@x.test','x',now()),('uL','l@x.test','x',now())`,
    `INSERT INTO employees(id,"userId","companyId","firstName","lastName",role,active,"createdAt","updatedAt") VALUES
      ('eA','uA','coA','Ana','Martin','ADMIN',true,now(),now()),('eL','uL','coA','Léo','Petit','EMPLOYEE',true,now(),now())`,
    `INSERT INTO employee_contracts(id,"companyId","employeeId",type,"startDate","weeklyMinutes","createdById","updatedAt") VALUES ('cL','coA','eL','CDI','2026-02-02',2100,'uA',now())`,
  ]) await db.$executeRawUnsafe(q)
})
after(async () => { await db.$disconnect() })

describe("date limite", () => {
  it("enregistrée ; refusée hier ou au-delà d'un an (jour de Paris)", async () => {
    refused(await svc.requestSignature(db, ADMIN, "cL", { kind: "CONTRACT", title: "", body: "", dueDate: "2026-12-09" }, D10), STAFF_ERRORS.dueDate)
    refused(await svc.requestSignature(db, ADMIN, "cL", { kind: "CONTRACT", title: "", body: "", dueDate: "2027-12-11" }, D10), STAFF_ERRORS.dueDate)
    // À 23 h 30 à Paris le 10, « hier » est le 9 ; à 00 h 30 le 11, le 10 devient hier.
    refused(await svc.requestSignature(db, ADMIN, "cL", { kind: "CONTRACT", title: "", body: "", dueDate: "2026-12-10" }, D11), STAFF_ERRORS.dueDate)
    ctr = ok(await svc.requestSignature(db, ADMIN, "cL", { kind: "CONTRACT", title: "", body: "", dueDate: "2026-12-10" }, D10)).id
    att = ok(await svc.requestSignature(db, ADMIN, "cL", { kind: "ATTESTATION", title: "", body: "Règlement lu.", dueDate: "" }, D10)).id
    const rows = await db.employeeContractSignature.findMany({ where: { id: { in: [ctr, att] } }, select: { id: true, dueDate: true } })
    const due = new Map(rows.map((r) => [r.id, r.dueDate?.toISOString().slice(0, 10) ?? null]))
    assert.deepEqual([due.get(ctr), due.get(att)], ["2026-12-10", null])
  })
  it("après le dernier jour : plus de signature ni de relance ; le refus reste possible ; liste « délai dépassé »", async () => {
    refused(await svc.signMine(db, LEO, ctr, { name: "Léo Petit", accept: true }, D11), STAFF_ERRORS.expired)
    refused(await svc.remindSignature(db, ADMIN, ctr, D11), STAFF_ERRORS.expiredReminder)
    const v = await svc.listCompanySignatures(db, "coA", "PENDING", D11)
    assert.deepEqual(new Map(v.rows.map((r) => [r.id, r.state])), new Map([[ctr, "EXPIRED"], [att, "PENDING"]]))
    const before = await svc.listCompanySignatures(db, "coA", "PENDING", D10)
    assert.equal(before.rows.find((r) => r.id === ctr)?.state, "PENDING")
    // L'attestation sans date limite reste signable.
    ok(await svc.signMine(db, LEO, att, { name: "Léo Petit", accept: true }, D11))
  })
  it("renvoi : la demande expirée est retirée avec une trace, la nouvelle part", async () => {
    const again = ok(await svc.requestSignature(db, ADMIN, "cL", { kind: "CONTRACT", title: "", body: "", dueDate: "2026-12-31" }, D11)).id
    const old = await db.employeeContractSignature.findUniqueOrThrow({ where: { id: ctr }, select: { status: true } })
    assert.equal(old.status, "WITHDRAWN")
    const log = await db.historyLog.findFirst({ where: { entityId: ctr, detail: "Demande au délai dépassé retirée avant un nouvel envoi." } })
    assert.ok(log)
    // Une demande en attente encore dans les délais bloque toujours un nouvel envoi.
    refused(await svc.requestSignature(db, ADMIN, "cL", { kind: "AMENDMENT", title: "", body: "" }, D11), STAFF_ERRORS.pending)
    ok(await svc.declineMine(db, LEO, again, "Pas d'accord", D11))
  })
  it("le refus reste possible après le délai", async () => {
    const late = ok(await svc.requestSignature(db, ADMIN, "cL", { kind: "AMENDMENT", title: "", body: "", dueDate: "2026-12-11" }, D11)).id
    ok(await svc.declineMine(db, LEO, late, "", new Date("2026-12-12T12:00:00Z")))
  })
})
