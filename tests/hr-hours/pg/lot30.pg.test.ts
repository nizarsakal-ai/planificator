/**
 * Heures RH, lot 30 sur une base PostgreSQL JETABLE, jeu SYNTHÉTIQUE : e-mail « document à signer » avec un transport
 * factice (aucun envoi réel) — éteint, envoyé et tracé, ignoré (responsable lui-même, salarié inactif, demande close,
 * autre société), échec du prestataire sans trace, adresse de l'application non https.
 * Exécution : TEST_PG_ADMIN_URL=... sh tests/billing/pg/with-disposable-db.sh hr_lot30 npm run test:hr-lot30:pg
 */
import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import { PrismaClient } from "@prisma/client"
import * as svc from "@/lib/hr-hours/staff.service"
import { sendSignatureMail, type SignatureMailDeps } from "@/lib/hr-hours/signature-mail.service"
import { SIGNATURE_MAIL_DETAIL } from "@/lib/hr-hours/signature-mail.core"

const db = new PrismaClient()
const ADMIN = { companyId: "coA", userId: "uA" }
const ADMIN_B = { companyId: "coB", userId: "uB" }
const T0 = new Date("2026-12-10T09:00:00Z")
const ok = <T>(r: { ok: true; value: T } | { ok: false; error: string }): T => { assert.ok(r.ok, r.ok ? "" : r.error); return (r as { ok: true; value: T }).value }
type Sent = { to: string; subject: string; text: string; idempotencyKey: string }
const fake = (sent: Sent[], fail = false): SignatureMailDeps => ({ enabled: true, appUrl: "https://app.test", send: async (m) => { if (fail) throw new Error("prestataire"); sent.push(m) } })
const logs = (id: string) => db.historyLog.count({ where: { entityId: id, detail: { in: Object.values(SIGNATURE_MAIL_DETAIL) } } })
let leo = "", self = "", ines = ""

before(async () => {
  for (const q of [
    `INSERT INTO companies(id,name,slug,"updatedAt") VALUES ('coA','Atelier Démo','a',now()),('coB','B','b',now())`,
    `INSERT INTO users(id,email,password,"updatedAt") VALUES ('uA','a@x.test','x',now()),('uL','l@x.test','x',now()),('uI','i@x.test','x',now()),('uB','b@x.test','x',now())`,
    `INSERT INTO employees(id,"userId","companyId","firstName","lastName",role,active,"createdAt","updatedAt") VALUES
      ('eA','uA','coA','Ana','Martin','ADMIN',true,now(),now()),('eL','uL','coA','Léo','Petit','EMPLOYEE',true,now(),now()),
      ('eI','uI','coA','Inès','Roy','EMPLOYEE',true,now(),now()),('eB','uB','coB','Bob','Durand','ADMIN',true,now(),now())`,
    `INSERT INTO employee_contracts(id,"companyId","employeeId",type,"startDate","weeklyMinutes","createdById","updatedAt") VALUES
      ('cL','coA','eL','CDI','2026-02-02',2100,'uA',now()),('cI','coA','eI','CDD','2026-03-02',1820,'uA',now()),('cA','coA','eA','CDI','2026-01-05',2100,'uA',now())`,
  ]) await db.$executeRawUnsafe(q)
  leo = ok(await svc.requestSignature(db, ADMIN, "cL", { kind: "ATTESTATION", title: "Remise de matériel", body: "Je reconnais avoir reçu un casque." })).id
  self = ok(await svc.requestSignature(db, ADMIN, "cA", { kind: "CONTRACT", title: "", body: "" })).id
  ines = ok(await svc.requestSignature(db, ADMIN, "cI", { kind: "CONTRACT", title: "", body: "" })).id
})
after(async () => { await db.$disconnect() })

describe("e-mail de signature", () => {
  it("éteint : rien n'est envoyé", async () => {
    const sent: Sent[] = []
    assert.equal(await sendSignatureMail(db, ADMIN, leo, "REQUEST", T0, { ...fake(sent), enabled: false }), "DISABLED")
    assert.equal(sent.length, 0)
  })
  it("envoyé au compte du salarié, sans le document, tracé au journal", async () => {
    const sent: Sent[] = []
    assert.equal(await sendSignatureMail(db, ADMIN, leo, "REQUEST", T0, fake(sent)), "SENT")
    assert.equal(sent.length, 1)
    assert.equal(sent[0].to, "l@x.test")
    assert.equal(sent[0].idempotencyKey, `hr-signature-request-${leo}`)
    assert.match(sent[0].subject, /Atelier Démo/)
    assert.match(sent[0].text, /https:\/\/app\.test\/mon-contrat/)
    assert.doesNotMatch(sent[0].subject + sent[0].text, /casque|Remise|Léo|Petit/)
    assert.equal(await logs(leo), 1)
    assert.equal(await sendSignatureMail(db, ADMIN, leo, "REMINDER", T0, fake(sent)), "SENT")
    assert.match(sent[1].subject, /^Rappel/)
  })
  it("ignoré : responsable lui-même, autre société, salarié inactif, demande close", async () => {
    const sent: Sent[] = []
    assert.equal(await sendSignatureMail(db, ADMIN, self, "REQUEST", T0, fake(sent)), "SKIPPED")
    assert.equal(await sendSignatureMail(db, ADMIN_B, leo, "REQUEST", T0, fake(sent)), "SKIPPED")
    await db.employee.update({ where: { id: "eI" }, data: { active: false } })
    assert.equal(await sendSignatureMail(db, ADMIN, ines, "REQUEST", T0, fake(sent)), "SKIPPED")
    await db.employee.update({ where: { id: "eI" }, data: { active: true } })
    ok(await svc.withdrawSignature(db, ADMIN, ines))
    assert.equal(await sendSignatureMail(db, ADMIN, ines, "REMINDER", T0, fake(sent)), "SKIPPED")
    assert.equal(sent.length, 0)
  })
  it("échec du prestataire ou adresse non https : « FAILED », sans trace ; la demande reste en attente", async () => {
    const before = await logs(leo)
    assert.equal(await sendSignatureMail(db, ADMIN, leo, "REMINDER", T0, fake([], true)), "FAILED")
    assert.equal(await sendSignatureMail(db, ADMIN, leo, "REMINDER", T0, { ...fake([]), appUrl: "http://app.test" }), "FAILED")
    assert.equal(await logs(leo), before)
    assert.equal((await db.employeeContractSignature.findUniqueOrThrow({ where: { id: leo } })).status, "PENDING")
  })
})
