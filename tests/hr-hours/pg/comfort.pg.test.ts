/**
 * Heures RH, lot 5 : confort sur une base PostgreSQL JETABLE, jeu SYNTHÉTIQUE. Disponibilités déclarées, créneau à
 * remplacer (suggestions classées, remplacement contrôlé), échéances et rappels rejouables, import des salariés,
 * isolation entre sociétés, bornes garanties en base.
 * Exécution : TEST_PG_ADMIN_URL=postgresql://postgres@127.0.0.1:5432/postgres \
 *   sh tests/billing/pg/with-disposable-db.sh hr_comfort npm run test:hr-comfort:pg
 */
import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import { PrismaClient } from "@prisma/client"
import { COMFORT_ERRORS, validateImportRows } from "@/lib/hr-hours/comfort.core"
import * as svc from "@/lib/hr-hours/comfort.service"
import { createShift } from "@/lib/hr-hours/hr-hours.service"

const db = new PrismaClient()
const A = { companyId: "coA", userId: "uA" }
const B = { companyId: "coB", userId: "uB" }
const NOW = new Date("2026-12-08T09:00:00Z") // mardi
const ok = <T>(r: { ok: true; value: T } | { ok: false; error: string }): T => { assert.ok(r.ok, r.ok ? "" : r.error); return (r as { ok: true; value: T }).value }
const refused = (r: { ok: boolean; error?: string }, error: string) => assert.deepEqual(r, { ok: false, error })
const rejects = (p: Promise<unknown>, pattern: RegExp) => assert.rejects(p, (e: Error) => pattern.test(e.message))
const shiftOf = (d: string, start: string, end: string, pause = "") => ({ day: d, start, end, breakMinutes: pause, position: "Accueil", note: "" })
const av = (weekday: number, start: string, end: string) => ({ weekday: String(weekday), start, end })
let s1 = "", s2 = "", plain = "", slotLeo = "", dLeo = "", dZoe = "", dTom = "", dBob = ""

before(async () => {
  const people = [["2", "Léo", "Petit", true], ["3", "Zoé", "Roux", true], ["4", "Max", "Noir", false], ["5", "Ida", "Blanc", true], ["6", "Eva", "Gris", true], ["7", "Tom", "Vert", true]] as const
  for (const sqlText of [
    `INSERT INTO companies(id,name,slug,"updatedAt") VALUES ('coA','A','a',now()),('coB','B','b',now())`,
    `INSERT INTO users(id,email,password,"updatedAt") VALUES ('uA','a@x.test','x',now()),('uB','b@x.test','x',now()),${people.map(([n]) => `('uA${n}','a${n}@x.test','x',now())`).join(",")}`,
    // Administratrice de la société A sans fiche salarié : elle reçoit aussi les rappels.
    `INSERT INTO users(id,email,password,role,"companyId","updatedAt") VALUES ('uAdm','adm@x.test','x','ADMIN','coA',now()),('uOff','off@x.test','x','ADMIN','coA',now())`,
    `UPDATE users SET active = false WHERE id = 'uOff'`,
    `INSERT INTO employees(id,"userId","companyId","firstName","lastName",role,active,"updatedAt") VALUES ('eA','uA','coA','Ana','Martin','ADMIN',true,now()),('eB','uB','coB','Bob','Durand','ADMIN',true,now()),${people.map(([n, f, l, a]) => `('eA${n}','uA${n}','coA','${f}','${l}','EMPLOYEE',${a},now())`).join(",")}`,
    `INSERT INTO employee_contracts(id,"companyId","employeeId",type,"startDate","weeklyMinutes","createdById","updatedAt") VALUES ('c2','coA','eA2','CDI','2026-01-01',2100,'uA',now()),('c5','coA','eA5','CDI','2026-01-01',1200,'uA',now())`,
    `INSERT INTO absences(id,"employeeId","companyId",type,status,"startDate","endDate","updatedAt") VALUES ('ab6','eA6','coA','SICK','APPROVED','2026-12-14','2026-12-14',now())`,
  ]) await db.$executeRawUnsafe(sqlText)
  // Lundi 14 décembre : Ana 9 h–17 h (1 h de pause) et 18 h–20 h ; Zoé 16 h–20 h (elle sera « occupée »). Mardi : Ana 9 h–12 h.
  s1 = ok(await createShift(db, A, "eA", shiftOf("2026-12-14", "09:00", "17:00", "60"))).id
  s2 = ok(await createShift(db, A, "eA", shiftOf("2026-12-14", "18:00", "20:00"))).id
  plain = ok(await createShift(db, A, "eA", shiftOf("2026-12-15", "09:00", "12:00"))).id
  ok(await createShift(db, A, "eA3", shiftOf("2026-12-14", "16:00", "20:00")))
})
after(async () => { await db.$disconnect() })

describe("disponibilités déclarées", () => {
  it("plage ajoutée et tracée ; recoupement, salarié inactif ou d'une autre société refusés", async () => {
    slotLeo = ok(await svc.addAvailability(db, A, "eA2", av(1, "08:00", "18:00"))).id
    const row = await db.employeeAvailability.findUniqueOrThrow({ where: { id: slotLeo } })
    assert.deepEqual([row.companyId, row.employeeId, row.weekday, row.startMinute, row.endMinute, row.updatedById], ["coA", "eA2", 1, 480, 1080, "uA"])
    refused(await svc.addAvailability(db, A, "eA2", av(1, "17:00", "19:00")), COMFORT_ERRORS.overlap)
    ok(await svc.addAvailability(db, A, "eA2", av(1, "18:00", "20:00")))
    ok(await svc.addAvailability(db, A, "eA2", av(2, "08:00", "18:00")))
    for (const id of ["eA4", "eB", "nope"]) refused(await svc.addAvailability(db, A, id, av(1, "08:00", "12:00")), COMFORT_ERRORS.employee)
    refused(await svc.addAvailability(db, A, "eA2", av(8, "08:00", "12:00")), COMFORT_ERRORS.weekday)
    refused(await svc.addAvailability(db, A, "eA2", av(3, "12:00", "08:00")), COMFORT_ERRORS.range)
    const log = await db.historyLog.findMany({ where: { companyId: "coA", entityType: "EmployeeAvailability" }, select: { detail: true, actorId: true } })
    assert.deepEqual([...new Set(log.map((l) => `${l.actorId}:${l.detail}`))], ["uA:Disponibilité déclarée"])
  })
  it("deux ajouts simultanés qui se recoupent : un seul passe", async () => {
    const both = await Promise.all([svc.addAvailability(db, A, "eA7", av(4, "08:00", "12:00")), svc.addAvailability(db, A, "eA7", av(4, "10:00", "14:00"))])
    assert.deepEqual(both.map((r) => r.ok).sort(), [false, true])
    await db.employeeAvailability.deleteMany({ where: { employeeId: "eA7" } })
  })
  it("plafond de 28 plages par salarié", async () => {
    for (let i = 0; i < 28; i++) { const h = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`; ok(await svc.addAvailability(db, A, "eA5", av(2, h(i * 30), h(i * 30 + 30)))) }
    refused(await svc.addAvailability(db, A, "eA5", av(3, "08:00", "09:00")), COMFORT_ERRORS.tooMany)
  })
  it("retrait : l'espace du salarié ne retire que SES plages ; une autre société ne voit rien", async () => {
    refused(await svc.deleteAvailability(db, A, slotLeo, "eA3"), COMFORT_ERRORS.availability)
    refused(await svc.deleteAvailability(db, B, slotLeo), COMFORT_ERRORS.availability)
    const extra = ok(await svc.addAvailability(db, { companyId: "coA", userId: "uA2" }, "eA2", av(5, "08:00", "12:00"))).id
    ok(await svc.deleteAvailability(db, { companyId: "coA", userId: "uA2" }, extra, "eA2"))
    assert.equal(await db.employeeAvailability.count({ where: { id: extra } }), 0)
    assert.deepEqual((await svc.listMyAvailability(db, "coA", "eA2")).map((s) => [s.weekday, s.startMinute, s.endMinute]), [[1, 480, 1080], [1, 1080, 1200], [2, 480, 1080]])
    assert.deepEqual(await svc.listMyAvailability(db, "coB", "eA2"), [])
    const view = await svc.listAvailabilityView(db, "coA")
    assert.deepEqual(view.employees.map((e) => e.id), ["eA5", "eA6", "eA", "eA2", "eA3", "eA7"], "actifs seulement, par nom")
    assert.deepEqual((await svc.listAvailabilityView(db, "coB")).slots, [])
  })
})

describe("créneau à remplacer", () => {
  it("marquage tracé, borné par la société ; rien à remplacer tant que rien n'est marqué", async () => {
    assert.deepEqual((await svc.listReplacementsView(db, "coA", NOW)).rows, [])
    refused(await svc.setShiftToReplace(db, B, s1, true), COMFORT_ERRORS.shift)
    ok(await svc.setShiftToReplace(db, A, s1, true))
    ok(await svc.setShiftToReplace(db, A, s2, true))
    assert.equal((await db.workShift.findUniqueOrThrow({ where: { id: s1 } })).toReplace, true)
    assert.deepEqual((await svc.listReplacementsView(db, "coB", NOW)).rows, [])
  })
  it("suggestions : titulaire, absents, occupés et inactifs écartés ; disponibilité déclarée d'abord, puis heures restantes au contrat", async () => {
    const { rows } = await svc.listReplacementsView(db, "coA", NOW)
    assert.deepEqual(rows.map((r) => [r.id, r.employee, r.day, r.startMinute, r.endMinute, r.workMinutes]), [[s1, "Martin Ana", "2026-12-14", 540, 1020, 420], [s2, "Martin Ana", "2026-12-14", 1080, 1200, 120]])
    // 9 h–17 h : Léo couvre (35 h − 7 h = 28 h restantes) ; Eva et Tom n'ont rien déclaré mais Eva est absente ; Ida ne couvre pas (mardi seulement) ; Zoé libre jusqu'à 16 h seulement.
    assert.deepEqual(rows[0].suggestions.map((s) => [s.id, s.availability, s.remainingMinutes, s.overContract]), [["eA2", "COVERS", 1680, false], ["eA7", "NONE_DECLARED", null, false], ["eA5", "NOT_COVERING", 780, false]])
    // 18 h–20 h : Léo couvre encore (deux plages jointives 8 h–18 h et 18 h–20 h), Zoé est occupée.
    assert.deepEqual(rows[1].suggestions.map((s) => [s.id, s.availability]), [["eA2", "COVERS"], ["eA7", "NONE_DECLARED"], ["eA5", "NOT_COVERING"]])
  })
  it("remplacement refusé : absent, occupé, inactif, autre société, titulaire lui-même, créneau non marqué", async () => {
    refused(await svc.reassignShift(db, A, s1, "eA6"), COMFORT_ERRORS.absent)
    refused(await svc.reassignShift(db, A, s1, "eA3"), COMFORT_ERRORS.busy)
    for (const id of ["eA4", "eB", "nope"]) refused(await svc.reassignShift(db, A, s1, id), COMFORT_ERRORS.employee)
    refused(await svc.reassignShift(db, A, s1, "eA"), COMFORT_ERRORS.sameEmployee)
    refused(await svc.reassignShift(db, A, plain, "eA2"), COMFORT_ERRORS.notToReplace)
    refused(await svc.reassignShift(db, B, s1, "eB"), COMFORT_ERRORS.shift)
    assert.equal((await db.workShift.findUniqueOrThrow({ where: { id: s1 } })).employeeId, "eA")
  })
  it("remplacement : le créneau change de salarié, n'est plus à remplacer, et la semaine du remplaçant en tient compte", async () => {
    assert.deepEqual(ok(await svc.reassignShift(db, A, s1, "eA2")), { monday: "2026-12-14" })
    const row = await db.workShift.findUniqueOrThrow({ where: { id: s1 } })
    assert.deepEqual([row.employeeId, row.toReplace, row.breakMinutes, row.position], ["eA2", false, 60, "Accueil"])
    const { rows } = await svc.listReplacementsView(db, "coA", NOW)
    assert.deepEqual(rows.map((r) => r.id), [s2])
    assert.deepEqual(rows[0].suggestions.map((s) => [s.id, s.remainingMinutes]), [["eA2", 1560], ["eA7", null], ["eA5", 1080]], "35 h − 7 h déjà confiées − 2 h")
    const log = await db.historyLog.findMany({ where: { companyId: "coA", entityType: "WorkShift", entityId: s1 }, orderBy: { createdAt: "asc" }, select: { detail: true } })
    assert.deepEqual(log.map((l) => l.detail).slice(-2), ["Créneau marqué à remplacer", "Créneau confié à un remplaçant"])
  })
  it("deux remplacements simultanés du même créneau : un seul passe", async () => {
    const both = await Promise.all([svc.reassignShift(db, A, s2, "eA7"), svc.reassignShift(db, A, s2, "eA5")])
    assert.deepEqual(both.map((r) => r.ok).sort(), [false, true])
    const row = await db.workShift.findUniqueOrThrow({ where: { id: s2 } })
    assert.ok(["eA7", "eA5"].includes(row.employeeId) && row.toReplace === false)
    assert.deepEqual((await svc.listReplacementsView(db, "coA", NOW)).rows, [])
  })
  it("un créneau passé depuis plus de 12 h n'est plus proposé ; le marquage s'annule", async () => {
    ok(await svc.setShiftToReplace(db, A, plain, true))
    assert.equal((await svc.listReplacementsView(db, "coA", new Date("2026-12-15T19:00:00Z"))).rows.length, 1)
    assert.equal((await svc.listReplacementsView(db, "coA", new Date("2026-12-16T09:00:00Z"))).rows.length, 0)
    ok(await svc.setShiftToReplace(db, A, plain, false))
    assert.equal((await db.workShift.findUniqueOrThrow({ where: { id: plain } })).toReplace, false)
  })
})

describe("échéances et rappels", () => {
  it("échéance enregistrée ; salarié inactif ou d'une autre société, libellé ou date invalides refusés", async () => {
    dLeo = ok(await svc.createDeadline(db, A, "eA2", { label: " Visite médicale ", dueDate: "2027-01-07", note: "" })).id // dans 30 jours
    dZoe = ok(await svc.createDeadline(db, A, "eA3", { label: "Permis CACES", dueDate: "2026-12-12", note: "Catégorie 3" })).id // dans 4 jours
    dTom = ok(await svc.createDeadline(db, A, "eA7", { label: "Titre de séjour", dueDate: "2026-12-01", note: "" })).id // dépassée
    ok(await svc.createDeadline(db, A, "eA5", { label: "Habilitation", dueDate: "2027-03-01", note: "" })) // lointaine
    dBob = ok(await svc.createDeadline(db, B, "eB", { label: "Carte pro", dueDate: "2026-12-08", note: "" })).id // aujourd'hui
    const row = await db.employeeDeadline.findUniqueOrThrow({ where: { id: dLeo } })
    assert.deepEqual([row.label, row.note, row.createdById, row.dueDate.toISOString().slice(0, 10)], ["Visite médicale", null, "uA", "2027-01-07"])
    for (const id of ["eA4", "eB"]) refused(await svc.createDeadline(db, A, id, { label: "X", dueDate: "2027-01-01", note: "" }), COMFORT_ERRORS.employee)
    refused(await svc.createDeadline(db, A, "eA2", { label: " ", dueDate: "2027-01-01", note: "" }), COMFORT_ERRORS.label)
    refused(await svc.createDeadline(db, A, "eA2", { label: "X", dueDate: "2027-02-30", note: "" }), COMFORT_ERRORS.dueDate)
    refused(await svc.createDeadline(db, A, "eA2", { label: "X", dueDate: "1999-01-01", note: "" }), COMFORT_ERRORS.dueDate)
    refused(await svc.createDeadline(db, A, "eA2", { label: "X", dueDate: "2027-01-01", note: "n".repeat(301) }), COMFORT_ERRORS.note)
  })
  it("liste : jours restants au jour de la société, la plus proche d'abord ; rien d'une autre société", async () => {
    const v = await svc.listDeadlinesView(db, "coA", NOW)
    assert.equal(v.today, "2026-12-08")
    assert.deepEqual(v.rows.map((r) => [r.employee, r.label, r.remaining]), [["Vert Tom", "Titre de séjour", -7], ["Roux Zoé", "Permis CACES", 4], ["Petit Léo", "Visite médicale", 30], ["Blanc Ida", "Habilitation", 83]])
    assert.deepEqual((await svc.listDeadlinesView(db, "coB", NOW)).rows.map((r) => [r.employee, r.remaining]), [["Durand Bob", 0]])
  })
  it("rappels : une notification par administrateur actif et par seuil, jamais deux fois ; rien pour l'échéance lointaine", async () => {
    assert.deepEqual(await svc.runDeadlineReminders(db, NOW), { companies: 2, candidates: 4, created: 7, alreadySent: 0, emailsSent: 0, emailsFailed: 0 })
    const sent = await db.notification.findMany({ where: { type: { in: ["EMPLOYEE_DEADLINE_EXPIRING", "EMPLOYEE_DEADLINE_EXPIRED"] } }, select: { userId: true, companyId: true, type: true, title: true, message: true, link: true } })
    assert.deepEqual(sent.map((n) => `${n.companyId}/${n.userId}/${n.type}/${n.title}/${n.message}`).sort(), [
      "coA/uA/EMPLOYEE_DEADLINE_EXPIRED/Échéance atteinte — Tom Vert/Titre de séjour : 01/12/2026",
      "coA/uA/EMPLOYEE_DEADLINE_EXPIRING/Échéance dans 30 jours — Léo Petit/Visite médicale : 07/01/2027",
      "coA/uA/EMPLOYEE_DEADLINE_EXPIRING/Échéance dans 4 jours — Zoé Roux/Permis CACES : 12/12/2026",
      "coA/uAdm/EMPLOYEE_DEADLINE_EXPIRED/Échéance atteinte — Tom Vert/Titre de séjour : 01/12/2026",
      "coA/uAdm/EMPLOYEE_DEADLINE_EXPIRING/Échéance dans 30 jours — Léo Petit/Visite médicale : 07/01/2027",
      "coA/uAdm/EMPLOYEE_DEADLINE_EXPIRING/Échéance dans 4 jours — Zoé Roux/Permis CACES : 12/12/2026",
      "coB/uB/EMPLOYEE_DEADLINE_EXPIRED/Échéance atteinte — Bob Durand/Carte pro : 08/12/2026",
    ])
    assert.ok(sent.every((n) => n.link === "/planning-horaire/echeances"))
    assert.deepEqual(await svc.runDeadlineReminders(db, NOW), { companies: 2, candidates: 4, created: 0, alreadySent: 7, emailsSent: 0, emailsFailed: 0 }, "rejeu sans effet")
    assert.deepEqual(await svc.runDeadlineReminders(db, new Date("2026-12-09T09:00:00Z")), { companies: 2, candidates: 4, created: 0, alreadySent: 7, emailsSent: 0, emailsFailed: 0 }, "même seuil le lendemain")
    assert.equal(await db.notification.count({ where: { type: { in: ["EMPLOYEE_DEADLINE_EXPIRING", "EMPLOYEE_DEADLINE_EXPIRED"] } } }), 7)
  })
  it("seuil suivant et renouvellement : nouveaux rappels pour la nouvelle date seulement", async () => {
    refused(await svc.setDeadlineDate(db, B, dLeo, "2026-12-14"), COMFORT_ERRORS.deadline)
    refused(await svc.setDeadlineDate(db, A, dLeo, "14/12/2026"), COMFORT_ERRORS.dueDate)
    ok(await svc.setDeadlineDate(db, A, dLeo, "2026-12-14")) // dans 6 jours : seuil des 7 jours
    assert.deepEqual(await svc.runDeadlineReminders(db, NOW), { companies: 2, candidates: 4, created: 2, alreadySent: 5, emailsSent: 0, emailsFailed: 0 })
    // Le 14 : Léo et Zoé passent au jour J ; Tom et Bob l'avaient déjà reçu.
    assert.deepEqual(await svc.runDeadlineReminders(db, new Date("2026-12-14T09:00:00Z")), { companies: 2, candidates: 4, created: 4, alreadySent: 3, emailsSent: 0, emailsFailed: 0 })
    ok(await svc.setDeadlineDate(db, A, dTom, "2027-12-01")) // renouvelée : plus aucun rappel avant novembre 2027
    assert.deepEqual(await svc.runDeadlineReminders(db, new Date("2026-12-14T09:00:00Z")), { companies: 2, candidates: 3, created: 0, alreadySent: 5, emailsSent: 0, emailsFailed: 0 })
  })
  it("salarié devenu inactif : plus de rappel ; suppression bornée par la société, reçus retirés avec l'échéance", async () => {
    await db.employee.update({ where: { id: "eA3" }, data: { active: false } })
    assert.deepEqual(await svc.runDeadlineReminders(db, new Date("2026-12-14T09:00:00Z")), { companies: 2, candidates: 2, created: 0, alreadySent: 3, emailsSent: 0, emailsFailed: 0 })
    await db.employee.update({ where: { id: "eA3" }, data: { active: true } })
    refused(await svc.deleteDeadline(db, B, dZoe), COMFORT_ERRORS.deadline)
    assert.ok(await db.employeeDeadlineReminder.count({ where: { deadlineId: dZoe } }) > 0)
    ok(await svc.deleteDeadline(db, A, dZoe))
    assert.equal(await db.employeeDeadline.count({ where: { id: dZoe } }), 0)
    assert.equal(await db.employeeDeadlineReminder.count({ where: { deadlineId: dZoe } }), 0)
    assert.equal(await db.employeeDeadlineReminder.count({ where: { deadlineId: dBob } }), 1)
  })
})

describe("import des salariés", () => {
  const HEADER = ["Prénom", "Nom", "E-mail", "Poste", "Téléphone", "Date d'embauche"]
  const deps = { hashPassword: async (p: string) => `h(${p.length})`, randomPassword: () => "secret-jamais-affiche" }
  it("lignes valides créées, doublons et erreurs laissés de côté sans bloquer les autres ; mot de passe jamais rendu", async () => {
    const rows = ok(validateImportRows(HEADER, [
      ["Nina", "Lemoine", "Nina@X.test", "Serveuse", "0600000001", "02/11/2026"],
      ["Léo", "Petit", "a2@x.test", "", "", ""], // déjà dans la société
      ["", "Sansnom", "pas-un-mail", "", "", "31/02/2026"],
      ["Max", "Noir", "a4@x.test", "", "", ""], // fiche inactive : réactivée
      ["Bob", "Durand", "b@x.test", "Extra", "", ""], // compte d'une autre société : rattaché ici comme simple salarié
    ]))
    assert.deepEqual([...await svc.existingMemberEmails(db, "coA", rows.map((r) => r.email))].sort(), ["a2@x.test"])
    const out = await svc.importEmployees(db, A, rows, deps)
    assert.deepEqual(out.map((o) => [o.line, o.email, o.status]), [[2, "nina@x.test", "CREATED"], [3, "a2@x.test", "SKIPPED"], [4, "pas-un-mail", "SKIPPED"], [5, "a4@x.test", "CREATED"], [6, "b@x.test", "CREATED"]])
    assert.match(out[1].message, /appartient déjà/)
    assert.match(out[2].message, /Prénom manquant ; E-mail invalide ; Date d'embauche invalide/)
    assert.doesNotMatch(JSON.stringify(out), /secret-jamais-affiche/)
    const nina = await db.employee.findFirstOrThrow({ where: { companyId: "coA", user: { email: "nina@x.test" } }, include: { user: true } })
    assert.deepEqual([nina.firstName, nina.lastName, nina.jobTitle, nina.phone, nina.role, nina.active, nina.hiredAt?.toISOString().slice(0, 10), nina.user.role, nina.user.companyId, nina.user.password], ["Nina", "Lemoine", "Serveuse", "0600000001", "EMPLOYEE", true, "2026-11-02", "EMPLOYEE", "coA", "h(21)"])
    assert.equal((await db.employee.findUniqueOrThrow({ where: { id: "eA4" } })).active, true)
    const bob = await db.employee.findFirstOrThrow({ where: { companyId: "coA", userId: "uB" } })
    assert.deepEqual([bob.role, bob.jobTitle], ["EMPLOYEE", "Extra"])
    assert.equal((await db.user.findUniqueOrThrow({ where: { id: "uB" } })).password, "x", "compte existant : mot de passe intact")
    assert.equal((await db.employee.findUniqueOrThrow({ where: { id: "eB" } })).role, "ADMIN", "fiche de l'autre société intacte")
    const log = await db.historyLog.findMany({ where: { companyId: "coA", entityType: "Employee", detail: "Salarié créé par import Excel" } })
    assert.equal(log.length, 3)
    assert.equal(await db.historyLog.count({ where: { companyId: "coB", entityType: "Employee" } }), 0)
  })
  it("rejeu du même fichier : plus rien n'est créé", async () => {
    const rows = ok(validateImportRows(HEADER, [["Nina", "Lemoine", "nina@x.test", "", "", ""], ["Max", "Noir", "a4@x.test", "", "", ""]]))
    const before = await db.employee.count()
    assert.deepEqual((await svc.importEmployees(db, A, rows, deps)).map((o) => o.status), ["SKIPPED", "SKIPPED"])
    assert.equal(await db.employee.count(), before)
  })
  it("compte désactivé ou réservé : ligne en échec, message sans détail technique", async () => {
    const rows = ok(validateImportRows(HEADER, [["Off", "Line", "off@x.test", "", "", ""]]))
    const out = await svc.importEmployees(db, A, rows, deps)
    assert.deepEqual(out.map((o) => [o.status, o.message]), [["FAILED", "Ce compte doit être vérifié par le Super Admin avant rattachement."]])
  })
})

describe("bornes garanties en base", () => {
  const avSql = (id: string, emp: string, co: string, wd: number, a: number, b: number) => db.$executeRawUnsafe(`INSERT INTO employee_availabilities(id,"companyId","employeeId",weekday,"startMinute","endMinute","updatedById") VALUES ('${id}','${co}','${emp}',${wd},${a},${b},'uA')`)
  it("disponibilité : jour 1 à 7, plage dans la journée, salarié et société cohérents", async () => {
    await rejects(avSql("x1", "eA", "coA", 8, 0, 60), /employee_availabilities_weekday_bound/)
    await rejects(avSql("x2", "eA", "coA", 1, 600, 600), /employee_availabilities_range_bound/)
    await rejects(avSql("x3", "eA", "coA", 1, 0, 1441), /employee_availabilities_range_bound/)
    await rejects(avSql("x4", "eB", "coA", 1, 0, 60), /employee_availabilities_employeeId_companyId_fkey/)
  })
  it("échéance : libellé, remarque et date bornés ; reçu : seuil connu, unique, rattaché à une échéance de la même société", async () => {
    const dl = (id: string, label: string, due: string, note = "NULL", emp = "eA", co = "coA") => db.$executeRawUnsafe(`INSERT INTO employee_deadlines(id,"companyId","employeeId",label,"dueDate",note,"createdById","updatedAt") VALUES ('${id}','${co}','${emp}','${label}','${due}',${note},'uA',now())`)
    await rejects(dl("y1", "", "2027-01-01"), /employee_deadlines_label_bound/)
    await rejects(dl("y2", "X", "2101-01-01"), /employee_deadlines_date_bound/)
    await rejects(dl("y3", "X", "2027-01-01", "''"), /employee_deadlines_note_bound/)
    await rejects(dl("y4", "X", "2027-01-01", "NULL", "eB", "coA"), /employee_deadlines_employeeId_companyId_fkey/)
    const rc = (id: string, deadline: string, co: string, threshold: number) => db.$executeRawUnsafe(`INSERT INTO employee_deadline_reminders(id,"companyId","deadlineId","dueDate","thresholdDays","recipientUserId") VALUES ('${id}','${co}','${deadline}','2026-12-08',${threshold},'uB')`)
    await rejects(rc("z1", dBob, "coB", 5), /employee_deadline_reminders_threshold_known/)
    await rejects(rc("z2", dBob, "coB", 0), /23505/)
    await rejects(rc("z3", dBob, "coA", 7), /employee_deadline_reminders_deadlineId_companyId_fkey/)
    await rejects(db.$executeRawUnsafe(`DELETE FROM employee_deadlines WHERE id = '${dBob}'`), /employee_deadline_reminders_deadlineId_companyId_fkey/)
    await rejects(db.$executeRawUnsafe(`DELETE FROM employees WHERE id = 'eA2'`), /fkey/)
  })
})
