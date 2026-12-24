/**
 * Heures RH, lot 11 sur une base PostgreSQL JETABLE, jeu SYNTHÉTIQUE : échéance reliée à une pièce du coffre des
 * documents RH (même salarié, même société), courrier de rappel facultatif, heures complémentaires d'un temps partiel,
 * rapport d'heures filtré par service, élément d'export « heures complémentaires ».
 * Exécution : TEST_PG_ADMIN_URL=postgresql://postgres@127.0.0.1:5432/postgres \
 *   sh tests/billing/pg/with-disposable-db.sh hr_lot11 npm run test:hr-lot11:pg
 */
import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import { PrismaClient } from "@prisma/client"
import { COMFORT_ERRORS } from "@/lib/hr-hours/comfort.core"
import * as svc from "@/lib/hr-hours/comfort.service"
import { getHoursReport } from "@/lib/hr-hours/hr-hours.service"

const db = new PrismaClient()
const A = { companyId: "coA", userId: "uA" }
const B = { companyId: "coB", userId: "uB" }
const NOW = new Date("2026-12-08T09:00:00Z")
const ok = <T>(r: { ok: true; value: T } | { ok: false; error: string }): T => { assert.ok(r.ok, r.ok ? "" : r.error); return (r as { ok: true; value: T }).value }
const refused = (r: { ok: boolean; error?: string }, error: string) => assert.deepEqual(r, { ok: false, error })
const day = (s: string) => new Date(`${s}T00:00:00Z`)
let dLeo = "", dZoe = "", dBob = ""

before(async () => {
  for (const sqlText of [
    `INSERT INTO companies(id,name,slug,"updatedAt") VALUES ('coA','A','a',now()),('coB','B','b',now())`,
    `INSERT INTO users(id,email,password,role,"companyId","updatedAt") VALUES
      ('uA','a@x.test','x','ADMIN','coA',now()),('uA2','a2@x.test','x','ADMIN','coA',now()),('uL','l@x.test','x','EMPLOYEE','coA',now()),
      ('uZ','z@x.test','x','EMPLOYEE','coA',now()),('uB','b@x.test','x','ADMIN','coB',now())`,
    `INSERT INTO employees(id,"userId","companyId","firstName","lastName",role,active,"createdAt","updatedAt") VALUES
      ('eL','uL','coA','Léo','Petit','EMPLOYEE',true,now(),now()),
      ('eZ','uZ','coA','Zoé','Roux','EMPLOYEE',true,now(),now()),
      ('eB','uB','coB','Bob','Durand','ADMIN',true,now(),now())`,
    `INSERT INTO hr_documents(id,"companyId","employeeId",category,period,title,status,sha256,size,"driveFileId","rootId","uploadedById","uploadKey","uploadIntent") VALUES
      ('docL1','coA','eL','IDENTITY','2026','Titre de séjour 2026','PUBLISHED','s1',10,'f1','r','uA','k1','i'),
      ('docL2','coA','eL','IDENTITY','2025','Ancien titre','REVIEWED','s2',10,'f2','r','uA','k2','i'),
      ('docL3','coA','eL','IDENTITY','2026','Envoi en cours','UPLOADING','s3',10,'f3','r','uA','k3','i'),
      ('docL4','coA','eL','IDENTITY','2026','Pièce bloquée','BLOCKED','s4',10,'f4','r','uA','k4','i'),
      ('docZ1','coA','eZ','MEDICAL','2026','Visite médicale','PUBLISHED','s5',10,'f5','r','uA','k5','i'),
      ('docB1','coB','eB','IDENTITY','2026','Carte pro','PUBLISHED','s6',10,'f6','r','uB','k6','i')`,
    `INSERT INTO employee_contracts(id,"companyId","employeeId",type,"startDate","endDate","weeklyMinutes","createdById","updatedAt") VALUES
      ('cL','coA','eL','CDI','2026-01-01',NULL,1200,'uA',now()),
      ('cZ','coA','eZ','CDI','2026-01-01',NULL,2100,'uA',now())`,
    `INSERT INTO hr_departments(id,"companyId",name,"createdById","updatedAt") VALUES ('depA','coA','Atelier','uA',now()),('depB','coB','Bureau','uB',now())`,
    `INSERT INTO employee_departments("employeeId","companyId","departmentId","assignedById") VALUES ('eL','coA','depA','uA')`,
  ]) await db.$executeRawUnsafe(sqlText)
  // Semaine du 2 au 6 novembre 2026 (heure d'hiver) : Léo 6 h par jour (30 h), Zoé 8 h par jour (40 h).
  for (const n of ["02", "03", "04", "05", "06"]) {
    await db.workShift.create({ data: { companyId: "coA", employeeId: "eL", startAt: new Date(`2026-11-${n}T07:00:00Z`), endAt: new Date(`2026-11-${n}T13:00:00Z`), breakMinutes: 0, createdById: "uA" } })
    await db.workShift.create({ data: { companyId: "coA", employeeId: "eZ", startAt: new Date(`2026-11-${n}T07:00:00Z`), endAt: new Date(`2026-11-${n}T15:00:00Z`), breakMinutes: 0, createdById: "uA" } })
  }
})
after(async () => { await db.$disconnect() })

describe("échéance reliée à une pièce du coffre", () => {
  it("pièce du même salarié reliée et tracée ; la liste la montre, avec les pièces lisibles du salarié seulement", async () => {
    dLeo = ok(await svc.createDeadline(db, A, "eL", { label: "Titre de séjour", dueDate: "2026-12-15", note: "" })).id // dans 7 jours
    dZoe = ok(await svc.createDeadline(db, A, "eZ", { label: "Visite médicale", dueDate: "2027-06-01", note: "" })).id
    dBob = ok(await svc.createDeadline(db, B, "eB", { label: "Carte pro", dueDate: "2026-12-08", note: "" })).id
    ok(await svc.linkDeadlineDocument(db, A, dLeo, "docL1"))
    const view = await svc.listDeadlinesView(db, "coA", NOW)
    const leo = view.rows.find((r) => r.id === dLeo), zoe = view.rows.find((r) => r.id === dZoe)
    assert.deepEqual(leo?.document, { id: "docL1", title: "Titre de séjour 2026", period: "2026" })
    assert.deepEqual(leo?.choices.map((c) => c.id).sort(), ["docL1", "docL2"], "ni l'envoi en cours, ni la pièce bloquée, ni celles d'un autre salarié")
    assert.deepEqual([zoe?.document, zoe?.choices.map((c) => c.id)], [null, ["docZ1"]])
    assert.equal(view.rows.some((r) => r.id === dBob), false)
    const log = await db.historyLog.findMany({ where: { entityType: "EmployeeDeadline", entityId: dLeo }, orderBy: { createdAt: "asc" }, select: { action: true, detail: true, companyId: true, actorId: true } })
    assert.deepEqual(log.at(-1), { action: "UPDATED", detail: "Document relié à l'échéance", companyId: "coA", actorId: "uA" })
  })
  it("refusés : pièce d'un autre salarié, d'une autre société, illisible ou inconnue ; échéance d'une autre société", async () => {
    for (const doc of ["docZ1", "docB1", "docL3", "docL4", "inconnu"]) refused(await svc.linkDeadlineDocument(db, A, dLeo, doc), COMFORT_ERRORS.deadlineDocument)
    refused(await svc.linkDeadlineDocument(db, B, dLeo, "docL1"), COMFORT_ERRORS.deadline)
    refused(await svc.linkDeadlineDocument(db, A, dBob, "docB1"), COMFORT_ERRORS.deadline)
    assert.equal((await db.employeeDeadline.findUnique({ where: { id: dLeo }, select: { documentId: true } }))?.documentId, "docL1", "le lien d'origine est intact")
  })
  it("même choix : rien n'est réécrit ; changement puis détachement tracés ; détacher deux fois est sans effet", async () => {
    const count = () => db.historyLog.count({ where: { entityType: "EmployeeDeadline", entityId: dLeo } })
    const before = await count()
    ok(await svc.linkDeadlineDocument(db, A, dLeo, "docL1"))
    assert.equal(await count(), before)
    ok(await svc.linkDeadlineDocument(db, A, dLeo, "docL2"))
    ok(await svc.linkDeadlineDocument(db, A, dLeo, ""))
    ok(await svc.linkDeadlineDocument(db, A, dLeo, ""))
    assert.equal(await count(), before + 2)
    assert.equal((await db.employeeDeadline.findUnique({ where: { id: dLeo }, select: { documentId: true } }))?.documentId, null)
    ok(await svc.linkDeadlineDocument(db, A, dLeo, "docL1"))
  })
  it("en base : une pièce d'une autre société ne peut pas être reliée, une pièce reliée ne peut pas disparaître", async () => {
    await assert.rejects(db.$executeRawUnsafe(`UPDATE employee_deadlines SET "documentId"='docB1' WHERE id='${dLeo}'`), /employee_deadlines_documentId_companyId_fkey/)
    await assert.rejects(db.$executeRawUnsafe(`DELETE FROM hr_documents WHERE id='docL1'`), /employee_deadlines_documentId_companyId_fkey/)
    assert.equal(await db.hrDocument.count(), 6, "le coffre n'a pas changé")
  })
  it("l'échéance se supprime toujours, la pièce reste", async () => {
    const tmp = ok(await svc.createDeadline(db, A, "eZ", { label: "Habilitation", dueDate: "2027-03-01", note: "" })).id
    ok(await svc.linkDeadlineDocument(db, A, tmp, "docZ1"))
    ok(await svc.deleteDeadline(db, A, tmp))
    assert.equal(await db.hrDocument.count({ where: { id: "docZ1" } }), 1)
  })
})

describe("courrier de rappel", () => {
  const sent: { to: string; title: string; documentTitle: string | null }[] = []
  it("sans expéditeur fourni : notifications seulement, comme avant ce lot", async () => {
    await db.employeeDeadline.update({ where: { id: dBob }, data: { dueDate: day("2027-08-01") } }) // hors rappel
    assert.deepEqual(await svc.runDeadlineReminders(db, new Date("2026-11-15T09:00:00Z")), { companies: 1, candidates: 1, created: 2, alreadySent: 0, emailsSent: 0, emailsFailed: 0 })
  })
  it("avec expéditeur : un courrier par NOUVELLE notification, avec le titre de la pièce suivie", async () => {
    const mailer: svc.ReminderMailer = async (m) => { sent.push({ to: m.to, title: m.texts.title, documentTitle: m.documentTitle }) }
    assert.deepEqual(await svc.runDeadlineReminders(db, NOW, mailer), { companies: 1, candidates: 1, created: 2, alreadySent: 0, emailsSent: 2, emailsFailed: 0 })
    assert.deepEqual(sent.sort((a, b) => (a.to < b.to ? -1 : 1)), [
      { to: "a2@x.test", title: "Échéance dans 7 jours — Léo Petit", documentTitle: "Titre de séjour 2026" },
      { to: "a@x.test", title: "Échéance dans 7 jours — Léo Petit", documentTitle: "Titre de séjour 2026" },
    ])
  })
  it("rejeu : ni notification ni courrier en double", async () => {
    const again: string[] = []
    assert.deepEqual(await svc.runDeadlineReminders(db, NOW, async (m) => { again.push(m.to) }), { companies: 1, candidates: 1, created: 0, alreadySent: 2, emailsSent: 0, emailsFailed: 0 })
    assert.deepEqual(again, [])
  })
  it("courrier en échec : compté, la notification reste, les autres destinataires sont servis", async () => {
    const delivered: string[] = []
    const flaky: svc.ReminderMailer = async (m) => { if (m.to === "a@x.test") throw new Error("fournisseur indisponible"); delivered.push(m.to) }
    assert.deepEqual(await svc.runDeadlineReminders(db, new Date("2026-12-15T09:00:00Z"), flaky), { companies: 1, candidates: 1, created: 2, alreadySent: 0, emailsSent: 1, emailsFailed: 1 })
    assert.deepEqual(delivered, ["a2@x.test"])
    assert.equal(await db.notification.count({ where: { companyId: "coA", type: "EMPLOYEE_DEADLINE_EXPIRED" } }), 2)
  })
  it("adresse choisie dans Paramètres : un seul courrier par échéance, chaque administrateur garde sa notification", async () => {
    await db.companySettings.upsert({ where: { companyId: "coA" }, create: { companyId: "coA", notificationEmail: "contact@x.test" }, update: { notificationEmail: "contact@x.test" } })
    const before = await db.employeeDeadline.findUniqueOrThrow({ where: { id: dLeo } })
    await db.employeeDeadline.update({ where: { id: dLeo }, data: { dueDate: day("2026-12-20") } })
    const to: string[] = []
    const r = await svc.runDeadlineReminders(db, new Date("2026-12-20T09:00:00Z"), async (m) => { to.push(m.to) })
    assert.deepEqual([r.created, r.emailsSent, r.emailsFailed], [2, 1, 0])
    assert.deepEqual(to, ["contact@x.test"])
    await db.employeeDeadline.update({ where: { id: dLeo }, data: { dueDate: before.dueDate } })
    await db.companySettings.update({ where: { companyId: "coA" }, data: { notificationEmail: null } })
  })
})

describe("rapport d'heures", () => {
  const from = day("2026-11-01"), to = day("2026-11-30")
  it("temps partiel de 20 h : 10 h complémentaires ; temps plein : 5 h supplémentaires", async () => {
    const { rows } = await getHoursReport(db, "coA", from, to)
    const of = (id: string) => rows.find((r) => r.employee.id === id)
    assert.deepEqual([of("eL")?.plannedMinutes, of("eL")?.normalMinutes, of("eL")?.complementaryMinutes, of("eL")?.overtimeMinutes], [1800, 1200, 600, 0])
    assert.deepEqual([of("eZ")?.plannedMinutes, of("eZ")?.normalMinutes, of("eZ")?.complementaryMinutes, of("eZ")?.overtimeMinutes], [2400, 2100, 0, 300])
  })
  it("filtre par service : seuls ses salariés ; service d'une autre société ou inconnu : personne", async () => {
    assert.deepEqual((await getHoursReport(db, "coA", from, to, { departmentId: "depA" })).rows.map((r) => r.employee.id), ["eL"])
    assert.deepEqual((await getHoursReport(db, "coA", from, to, { departmentId: "depB" })).rows, [])
    assert.deepEqual((await getHoursReport(db, "coA", from, to, { departmentId: "inconnu" })).rows, [])
    assert.deepEqual((await getHoursReport(db, "coA", from, to, { departmentId: null })).rows.map((r) => r.employee.id).sort(), ["eL", "eZ"])
  })
})

describe("élément d'export « heures complémentaires »", () => {
  it("accepté en base ; une valeur hors liste reste refusée", async () => {
    await db.$executeRawUnsafe(`INSERT INTO payroll_export_codes(id,"companyId",element,"exportCode","updatedById","updatedAt") VALUES ('pc1','coA','COMPLEMENTARY_HOURS','HC01','uA',now())`)
    await assert.rejects(db.$executeRawUnsafe(`INSERT INTO payroll_export_codes(id,"companyId",element,"exportCode","updatedById","updatedAt") VALUES ('pc2','coA','AUTRE','X1','uA',now())`), /payroll_export_codes_element_known/)
  })
})
