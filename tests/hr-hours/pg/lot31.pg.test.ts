/**
 * Heures RH, lot 31 sur une base PostgreSQL JETABLE, jeu SYNTHÉTIQUE : e-mail au responsable après la signature ou le
 * refus, avec un transport factice (aucun envoi réel) — éteint, envoyé et tracé, ignoré (autre salarié, issue qui ne
 * correspond pas, responsable devenu inactif ou non administrateur), échec du prestataire sans trace.
 * Exécution : TEST_PG_ADMIN_URL=... sh tests/billing/pg/with-disposable-db.sh hr_lot31 npm run test:hr-lot31:pg
 */
import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import { PrismaClient } from "@prisma/client"
import * as svc from "@/lib/hr-hours/staff.service"
import { sendAnswerMail, type SignatureMailDeps } from "@/lib/hr-hours/signature-mail.service"
import { ANSWER_MAIL_DETAIL } from "@/lib/hr-hours/signature-mail.core"

const db = new PrismaClient()
const ADMIN = { companyId: "coA", userId: "uA" }
const LEO = { companyId: "coA", userId: "uL", employeeId: "eL" }
const INES = { companyId: "coA", userId: "uI", employeeId: "eI" }
const T0 = new Date("2026-12-10T09:00:00Z")
const ok = <T>(r: { ok: true; value: T } | { ok: false; error: string }): T => { assert.ok(r.ok, r.ok ? "" : r.error); return (r as { ok: true; value: T }).value }
type Sent = { to: string; subject: string; text: string; idempotencyKey: string }
const fake = (sent: Sent[], fail = false): SignatureMailDeps => ({ enabled: true, appUrl: "https://app.test", send: async (m) => { if (fail) throw new Error("prestataire"); sent.push(m) } })
const logs = (id: string) => db.historyLog.count({ where: { entityId: id, detail: { in: Object.values(ANSWER_MAIL_DETAIL) } } })
let signed = "", declined = ""

before(async () => {
  for (const q of [
    `INSERT INTO companies(id,name,slug,"updatedAt") VALUES ('coA','Atelier Démo','a',now())`,
    `INSERT INTO users(id,email,password,"updatedAt") VALUES ('uA','a@x.test','x',now()),('uL','l@x.test','x',now()),('uI','i@x.test','x',now())`,
    `INSERT INTO employees(id,"userId","companyId","firstName","lastName",role,active,"createdAt","updatedAt") VALUES
      ('eA','uA','coA','Ana','Martin','ADMIN',true,now(),now()),('eL','uL','coA','Léo','Petit','EMPLOYEE',true,now(),now()),
      ('eI','uI','coA','Inès','Roy','EMPLOYEE',true,now(),now())`,
    `INSERT INTO employee_contracts(id,"companyId","employeeId",type,"startDate","weeklyMinutes","createdById","updatedAt") VALUES
      ('cL','coA','eL','CDI','2026-02-02',2100,'uA',now()),('cI','coA','eI','CDD','2026-03-02',1820,'uA',now())`,
  ]) await db.$executeRawUnsafe(q)
  signed = ok(await svc.requestSignature(db, ADMIN, "cL", { kind: "ATTESTATION", title: "Remise de matériel", body: "Je reconnais avoir reçu un casque." })).id
  declined = ok(await svc.requestSignature(db, ADMIN, "cI", { kind: "CONTRACT", title: "", body: "" })).id
  ok(await svc.signMine(db, LEO, signed, { name: "Léo Petit", accept: true }, T0))
  ok(await svc.declineMine(db, INES, declined, "Pas d'accord", T0))
})
after(async () => { await db.$disconnect() })

describe("e-mail au responsable", () => {
  it("éteint : rien n'est envoyé", async () => {
    const sent: Sent[] = []
    assert.equal(await sendAnswerMail(db, LEO, signed, "SIGNED", T0, { ...fake(sent), enabled: false }), "DISABLED")
    assert.equal(sent.length, 0)
  })
  it("signature puis refus : envoyés au responsable, sans nom ni document, tracés", async () => {
    const sent: Sent[] = []
    assert.equal(await sendAnswerMail(db, LEO, signed, "SIGNED", T0, fake(sent)), "SENT")
    assert.equal(await sendAnswerMail(db, INES, declined, "DECLINED", T0, fake(sent)), "SENT")
    assert.deepEqual(sent.map((m) => m.to), ["a@x.test", "a@x.test"])
    assert.equal(sent[0].idempotencyKey, `hr-signature-answer-${signed}`)
    assert.match(sent[0].text, /https:\/\/app\.test\/planning-horaire\/signatures/)
    assert.match(sent[1].subject, /^Signature refusée/)
    for (const m of sent) assert.doesNotMatch(m.subject + m.text, /casque|Remise|Léo|Petit|Inès|Roy|accord/)
    assert.equal(await logs(signed), 1)
    assert.equal(await logs(declined), 1)
  })
  it("ignoré : réponse d'un autre salarié, issue qui ne correspond pas, responsable plus administrateur ou inactif", async () => {
    const sent: Sent[] = []
    assert.equal(await sendAnswerMail(db, INES, signed, "SIGNED", T0, fake(sent)), "SKIPPED")
    assert.equal(await sendAnswerMail(db, LEO, signed, "DECLINED", T0, fake(sent)), "SKIPPED")
    await db.employee.update({ where: { id: "eA" }, data: { role: "EMPLOYEE" } })
    assert.equal(await sendAnswerMail(db, LEO, signed, "SIGNED", T0, fake(sent)), "SKIPPED")
    await db.employee.update({ where: { id: "eA" }, data: { role: "ADMIN", active: false } })
    assert.equal(await sendAnswerMail(db, LEO, signed, "SIGNED", T0, fake(sent)), "SKIPPED")
    await db.employee.update({ where: { id: "eA" }, data: { active: true } })
    assert.equal(sent.length, 0)
  })
  it("échec du prestataire ou adresse non https : « FAILED », sans trace", async () => {
    const before = await logs(signed)
    assert.equal(await sendAnswerMail(db, LEO, signed, "SIGNED", T0, fake([], true)), "FAILED")
    assert.equal(await sendAnswerMail(db, LEO, signed, "SIGNED", T0, { ...fake([]), appUrl: "http://app.test" }), "FAILED")
    assert.equal(await logs(signed), before)
  })
})
