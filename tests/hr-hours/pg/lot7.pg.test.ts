/**
 * Heures RH, lot 7 (finitions) : service sur une base PostgreSQL JETABLE, jeu SYNTHÉTIQUE. Modification d'un créneau, copie
 * d'une semaine, message au salarié à la publication, correction d'un contrat, présences limitées à l'équipe d'un chef
 * d'équipe, compteurs du tableau de bord, isolation entre sociétés.
 * Exécution : TEST_PG_ADMIN_URL=postgresql://postgres@127.0.0.1:5432/postgres \
 *   sh tests/billing/pg/with-disposable-db.sh hr_lot7 npm run test:hr-lot7:pg
 */
import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import { PrismaClient } from "@prisma/client"
import * as svc from "@/lib/hr-hours/hr-hours.service"
import * as att from "@/lib/hr-hours/attendance.service"
import * as comfort from "@/lib/hr-hours/comfort.service"
import { getHrTodo } from "@/lib/hr-hours/hr-todo.service"
import { HR_HOURS_ERRORS, parseDay } from "@/lib/hr-hours/hr-hours.core"
import { ATTENDANCE_ERRORS } from "@/lib/hr-hours/attendance.core"

const db = new PrismaClient()
const A = { companyId: "coA", userId: "uA" }
const B = { companyId: "coB", userId: "uB" }
/** Chef d'équipe Lia : son équipe se limite à Max. */
const LEADER = { companyId: "coA", userId: "uL", scope: ["eM"] as readonly string[] }
const t = (iso: string) => new Date(iso)
const day = (s: string) => parseDay(s) as Date
const ok = <T>(r: { ok: true; value: T } | { ok: false; error: string }): T => { assert.ok(r.ok, r.ok ? "" : r.error); return (r as { ok: true; value: T }).value }
const refused = (r: { ok: boolean; error?: string }, error: string) => assert.deepEqual(r, { ok: false, error })
const slot = (d: string, start: string, end: string, pause = "60") => ({ day: d, start, end, breakMinutes: pause, position: "Atelier", note: "" })
const notes = (userId: string) => db.notification.findMany({ where: { userId }, orderBy: { createdAt: "asc" }, select: { type: true, title: true, message: true, link: true, companyId: true } })
const weekOf = (companyId: string, from: string, to: string) => db.workShift.findMany({ where: { companyId, startAt: { gte: t(from), lt: t(to) } }, orderBy: [{ startAt: "asc" }, { employeeId: "asc" }], select: { employeeId: true, startAt: true, endAt: true, status: true, breakMinutes: true, position: true, toReplace: true } })

before(async () => {
  for (const sqlText of [
    `INSERT INTO companies(id,name,slug,"updatedAt") VALUES ('coA','A','a',now()),('coB','B','b',now())`,
    `INSERT INTO users(id,email,password,"updatedAt") VALUES ('uA','a@x.test','x',now()),('uL','l@x.test','x',now()),('uM','m@x.test','x',now()),('uO','o@x.test','x',now()),('uI','i@x.test','x',now()),('uB','b@x.test','x',now())`,
    `INSERT INTO employees(id,"userId","companyId","firstName","lastName",role,active,"updatedAt") VALUES
      ('eA','uA','coA','Ana','Martin','ADMIN',true,now()),('eL','uL','coA','Lia','Chef','TEAM_LEADER',true,now()),
      ('eM','uM','coA','Max','Membre','EMPLOYEE',true,now()),('eO','uO','coA','Oda','Autre','EMPLOYEE',true,now()),
      ('eI','uI','coA','Ivo','Parti','EMPLOYEE',false,now()),('eB','uB','coB','Bob','Durand','ADMIN',true,now())`,
    // Semaine d'arrivée de la copie (lundi 21 décembre 2026) : Max absent le mardi 22, Oda déjà prise le mercredi 23.
    `INSERT INTO absences(id,"employeeId","companyId",type,status,"startDate","endDate","updatedAt") VALUES ('ab1','eM','coA','VACATION','APPROVED','2026-12-22','2026-12-22',now())`,
    `INSERT INTO work_shifts(id,"companyId","employeeId","startAt","endAt","breakMinutes",status,"createdById","updatedAt") VALUES
      ('x1','coA','eO','2026-12-23T09:00:00Z','2026-12-23T12:00:00Z',0,'PUBLISHED','uA',now()),
      ('xi','coA','eI','2026-12-17T07:00:00Z','2026-12-17T16:00:00Z',60,'DRAFT','uA',now()),
      ('xb','coB','eB','2026-12-14T07:00:00Z','2026-12-14T16:00:00Z',60,'DRAFT','uB',now())`,
  ]) await db.$executeRawUnsafe(sqlText)
})
after(() => db.$disconnect())

describe("modifier un créneau", () => {
  let first = "", second = ""
  it("brouillon : jour, heures, pause et poste changés ; statut conservé, aucun message", async () => {
    first = ok(await svc.createShift(db, A, "eM", slot("2026-12-14", "08:00", "17:00"))).id
    second = ok(await svc.createShift(db, A, "eM", slot("2026-12-15", "22:00", "06:00", "30"))).id
    assert.deepEqual(ok(await svc.updateShift(db, A, first, { ...slot("2026-12-14", "09:00", "18:30", "45"), position: "Accueil" })), { monday: "2026-12-14" })
    const s = await db.workShift.findUniqueOrThrow({ where: { id: first } })
    assert.deepEqual([s.startAt.toISOString(), s.endAt.toISOString(), s.breakMinutes, s.position, s.status], ["2026-12-14T08:00:00.000Z", "2026-12-14T17:30:00.000Z", 45, "Accueil", "DRAFT"])
    assert.deepEqual(await notes("uM"), [])
  })
  it("refus : chevauchement avec un autre créneau du salarié (pas avec lui-même), absence validée, saisie invalide, autre société", async () => {
    refused(await svc.updateShift(db, A, first, slot("2026-12-15", "23:00", "02:00")), HR_HOURS_ERRORS.shiftOverlap)
    ok(await svc.updateShift(db, A, first, slot("2026-12-14", "09:30", "18:00")))
    refused(await svc.updateShift(db, A, first, slot("2026-12-22", "08:00", "17:00")), HR_HOURS_ERRORS.absent)
    refused(await svc.updateShift(db, A, first, slot("2026-12-14", "08:00", "08:00")), HR_HOURS_ERRORS.sameTime)
    refused(await svc.updateShift(db, B, first, slot("2026-12-14", "08:00", "17:00")), HR_HOURS_ERRORS.shift)
    refused(await svc.updateShift(db, A, "xb", slot("2026-12-14", "08:00", "17:00")), HR_HOURS_ERRORS.shift)
    refused(await svc.updateShift(db, A, "inconnu", slot("2026-12-14", "08:00", "17:00")), HR_HOURS_ERRORS.shift)
  })
  it("changement de semaine : la page rouvre la semaine d'arrivée ; journal d'activité écrit", async () => {
    assert.deepEqual(ok(await svc.updateShift(db, A, second, slot("2026-12-09", "22:00", "06:00", "30"))), { monday: "2026-12-07" })
    ok(await svc.updateShift(db, A, second, slot("2026-12-15", "22:00", "06:00", "30")))
    assert.equal(await db.historyLog.count({ where: { companyId: "coA", entityType: "WorkShift", entityId: second, action: "UPDATED" } }), 2)
  })
})

describe("publication : le salarié est prévenu", () => {
  it("un message par salarié concerné (pas par créneau), lien vers « Mon planning » ; fiche inactive et autre société non prévenues", async () => {
    ok(await svc.createShift(db, A, "eO", slot("2026-12-16", "08:00", "12:00", "0")))
    assert.deepEqual(ok(await svc.publishWeek(db, A, "2026-12-14")), { count: 4, notified: 2 })
    const max = await notes("uM")
    assert.equal(max.length, 1)
    assert.deepEqual([max[0].type, max[0].title, max[0].link, max[0].companyId], ["ASSIGNMENT_CREATED", "Vos horaires sont publiés", "/planning/moi", "coA"])
    assert.match(max[0].message, /^Semaine du 14 décembre 2026 : 2 créneaux/)
    assert.match((await notes("uO"))[0].message, /: 1 créneau à consulter/)
    assert.deepEqual(await notes("uI"), [])
    assert.deepEqual(await notes("uB"), [])
    assert.deepEqual(await notes("uA"), [])
    refused(await svc.publishWeek(db, A, "2026-12-14"), HR_HOURS_ERRORS.nothingToPublish)
    assert.equal((await notes("uM")).length, 1)
  })
  it("créneau déjà publié modifié : le salarié reçoit le nouvel horaire", async () => {
    const id = (await db.workShift.findFirstOrThrow({ where: { employeeId: "eO", startAt: t("2026-12-16T07:00:00Z") } })).id
    ok(await svc.updateShift(db, A, id, slot("2026-12-16", "13:00", "17:00", "0")))
    const oda = await notes("uO")
    assert.equal(oda.length, 2)
    assert.deepEqual([oda[1].title, oda[1].link], ["Un de vos horaires a changé", "/planning/moi"])
    assert.match(oda[1].message, /16 décembre 2026, de 13:00 à 17:00/)
    assert.equal((await db.workShift.findUniqueOrThrow({ where: { id } })).status, "PUBLISHED")
  })
})

describe("copier une semaine", () => {
  it("mêmes jours et heures locales, en brouillon ; absence validée, créneau déjà présent et fiche inactive laissés de côté", async () => {
    refused(await svc.copyWeek(db, A, "2026-12-14", "2026-12-16"), HR_HOURS_ERRORS.sameWeek)
    refused(await svc.copyWeek(db, A, "2026-12-15", "2026-12-21"), HR_HOURS_ERRORS.week)
    refused(await svc.copyWeek(db, A, "2026-11-02", "2026-12-21"), HR_HOURS_ERRORS.nothingToCopy)
    // Source : Max lundi 09:30–18:00 et mardi 22:00–06:00, Oda mercredi 13:00–17:00, Ivo (inactif) jeudi. N'importe quel
    // jour de la semaine d'arrivée convient (ici le jeudi 24) : la copie se cale sur le lundi 21.
    assert.deepEqual(ok(await svc.copyWeek(db, A, "2026-12-14", "2026-12-24")), { created: 2, skipped: 2, monday: "2026-12-21" })
    const copied = (await weekOf("coA", "2026-12-20T23:00:00Z", "2026-12-27T23:00:00Z")).filter((s) => s.status === "DRAFT")
    assert.deepEqual(copied.map((s) => [s.employeeId, s.startAt.toISOString(), s.endAt.toISOString(), s.breakMinutes, s.position, s.toReplace]), [
      ["eM", "2026-12-21T08:30:00.000Z", "2026-12-21T17:00:00.000Z", 60, "Atelier", false],
      ["eO", "2026-12-23T12:00:00.000Z", "2026-12-23T16:00:00.000Z", 0, "Atelier", false],
    ])
    refused(await svc.copyWeek(db, A, "2026-12-14", "2026-12-21"), HR_HOURS_ERRORS.nothingCopied)
    assert.equal((await weekOf("coB", "2026-12-20T23:00:00Z", "2026-12-27T23:00:00Z")).length, 0)
  })
  it("isolation : une société ne copie que ses créneaux ; changement d'heure : l'heure locale est conservée", async () => {
    assert.deepEqual(ok(await svc.copyWeek(db, B, "2026-12-14", "2026-12-28")), { created: 1, skipped: 0, monday: "2026-12-28" })
    assert.deepEqual((await weekOf("coA", "2026-12-27T23:00:00Z", "2027-01-03T23:00:00Z")).length, 0)
    // Lundi 19 octobre 2026, 08:00 à Paris = 06:00 UTC (heure d'été) ; lundi 26, après le passage à l'heure d'hiver = 07:00 UTC.
    ok(await svc.createShift(db, A, "eL", slot("2026-10-19", "08:00", "12:00", "0")))
    ok(await svc.copyWeek(db, A, "2026-10-19", "2026-10-26"))
    const winter = await weekOf("coA", "2026-10-25T23:00:00Z", "2026-11-01T23:00:00Z")
    assert.deepEqual(winter.map((s) => [s.startAt.toISOString(), s.endAt.toISOString()]), [["2026-10-26T07:00:00.000Z", "2026-10-26T11:00:00.000Z"]])
  })
})

describe("corriger un contrat", () => {
  const cdi = { type: "CDI", startDate: "2026-09-01", endDate: "2026-12-31", weeklyHours: "35", hourlyRate: "12,50", monthlyBase: "" }
  it("durée, type et taux modifiés ; chevauchement avec un autre contrat refusé (pas avec lui-même) ; autre société introuvable", async () => {
    const first = ok(await svc.createContract(db, A, "eM", cdi)).id
    const next = ok(await svc.createContract(db, A, "eM", { ...cdi, startDate: "2027-01-01", endDate: "" })).id
    assert.deepEqual(ok(await svc.updateContract(db, A, first, { ...cdi, weeklyHours: "24", hourlyRate: "14" })), { employeeId: "eM" })
    const c = await db.employeeContract.findUniqueOrThrow({ where: { id: first } })
    assert.deepEqual([c.weeklyMinutes, c.hourlyRateCents, c.type], [1440, 1400, "CDI"])
    refused(await svc.updateContract(db, A, first, { ...cdi, endDate: "2027-02-01" }), HR_HOURS_ERRORS.contractOverlap)
    refused(await svc.updateContract(db, A, first, { ...cdi, type: "CDD", endDate: "" }), HR_HOURS_ERRORS.cddEnd)
    refused(await svc.updateContract(db, A, first, { ...cdi, weeklyHours: "0" }), HR_HOURS_ERRORS.weekly)
    refused(await svc.updateContract(db, B, first, cdi), HR_HOURS_ERRORS.contract)
    ok(await svc.updateContract(db, A, next, { ...cdi, type: "CDD", startDate: "2027-01-01", endDate: "2027-06-30" }))
    assert.equal(await db.historyLog.count({ where: { companyId: "coA", entityType: "EmployeeContract", action: "UPDATED" } }), 2)
  })
})

describe("présences : un chef d'équipe n'agit que sur son équipe", () => {
  // Jeudi 10 décembre 2026 à midi (Paris). Mercredi 9 : créneaux publiés de Max et d'Oda, 08:00–12:00.
  const now = t("2026-12-10T11:00:00Z")
  const manual = { day: "2026-12-09", time: "08:00", direction: "IN", reason: "Oubli de badger", nextDay: false }
  before(async () => {
    await db.$executeRawUnsafe(`INSERT INTO work_shifts(id,"companyId","employeeId","startAt","endAt","breakMinutes",status,"createdById","updatedAt") VALUES
      ('p1','coA','eM','2026-12-09T07:00:00Z','2026-12-09T11:00:00Z',0,'PUBLISHED','uA',now()),
      ('p2','coA','eO','2026-12-09T07:00:00Z','2026-12-09T11:00:00Z',0,'PUBLISHED','uA',now()),
      ('p3','coA','eL','2026-12-09T07:00:00Z','2026-12-09T11:00:00Z',0,'PUBLISHED','uA',now())`)
  })
  it("la vue ne montre que l'équipe ; hors équipe : saisie, annulation et validation refusées comme pour un salarié introuvable", async () => {
    const view = await att.getAttendanceView(db, "coA", day("2026-12-09"), now, LEADER.scope)
    assert.deepEqual(view.rows.map((r) => r.employee.id), ["eM"])
    assert.deepEqual(view.counts, { validated: 0, toValidate: 1, blocked: 0 })
    assert.ok((await att.getAttendanceView(db, "coA", day("2026-12-09"), now)).rows.length >= 4)
    assert.deepEqual((await att.getAttendanceView(db, "coA", day("2026-12-09"), now, [])).rows, [])
    refused(await att.addManualPunch(db, LEADER, "eO", manual, now), ATTENDANCE_ERRORS.employee)
    refused(await att.addManualPunch(db, LEADER, "eL", manual, now), ATTENDANCE_ERRORS.employee)
    refused(await att.validateAttendance(db, LEADER, "eO", { day: "2026-12-09", status: "", note: "" }, now), ATTENDANCE_ERRORS.employee)
    const odaPunch = ok(await att.addManualPunch(db, A, "eO", manual, now)).id
    refused(await att.voidPunch(db, LEADER, odaPunch, "Erreur", now), ATTENDANCE_ERRORS.punch)
    assert.equal(await db.attendanceDay.count({ where: { companyId: "coA" } }), 0)
  })
  it("dans l'équipe : saisie, annulation, validation groupée limitée à l'équipe, annulation de validation", async () => {
    const maxIn = ok(await att.addManualPunch(db, LEADER, "eM", manual, now)).id
    ok(await att.voidPunch(db, LEADER, maxIn, "Saisi par erreur", now))
    assert.deepEqual(await att.validateAllReady(db, LEADER, "2026-12-09", now), { ok: true, value: { validated: 1, left: 0 } })
    const rows = await db.attendanceDay.findMany({ where: { companyId: "coA" }, select: { employeeId: true, validatedById: true } })
    assert.deepEqual(rows, [{ employeeId: "eM", validatedById: "uL" }])
    refused(await att.unvalidateAttendance(db, LEADER, "eO", "2026-12-09"), ATTENDANCE_ERRORS.notValidated)
    ok(await att.validateAttendance(db, A, "eL", { day: "2026-12-09", status: "", note: "" }, now))
    refused(await att.unvalidateAttendance(db, LEADER, "eL", "2026-12-09"), ATTENDANCE_ERRORS.notValidated)
    assert.equal(await db.attendanceDay.count({ where: { companyId: "coA" } }), 2)
  })
  it("créneau d'un jour déjà validé : modification refusée, sur l'ancien jour comme sur le nouveau", async () => {
    refused(await svc.updateShift(db, A, "p1", slot("2026-12-09", "09:00", "12:00", "0")), HR_HOURS_ERRORS.dayValidated)
    const free = ok(await svc.createShift(db, A, "eM", slot("2026-12-08", "08:00", "12:00", "0"))).id
    refused(await svc.updateShift(db, A, free, slot("2026-12-09", "13:00", "17:00", "0")), HR_HOURS_ERRORS.dayValidated)
    ok(await att.unvalidateAttendance(db, LEADER, "eM", "2026-12-09"))
    ok(await svc.updateShift(db, A, free, slot("2026-12-09", "13:00", "17:00", "0")))
  })
})

describe("tableau de bord : ce qui attend une décision", () => {
  const now = t("2026-12-10T11:00:00Z")
  const all = { attendance: true, comfort: true }
  it("présences à valider sur 7 jours (aujourd'hui exclu), échéances à 30 jours, créneaux à remplacer ; compteurs éteints = null", async () => {
    // À cet instant : Max et Oda ont un créneau publié le 9 sans validation (celui de Lia est validé) ; le brouillon du 9 ne compte pas.
    ok(await comfort.createDeadline(db, A, "eM", { label: "Visite médicale", dueDate: "2026-12-20", note: "" }))
    ok(await comfort.createDeadline(db, A, "eO", { label: "Permis", dueDate: "2026-11-30", note: "" }))
    ok(await comfort.createDeadline(db, A, "eO", { label: "Habilitation", dueDate: "2027-03-01", note: "" }))
    ok(await comfort.setShiftToReplace(db, A, "x1", true))
    ok(await comfort.setShiftToReplace(db, A, "p2", true))   // passé de plus de 12 heures : ne compte plus
    assert.deepEqual(await getHrTodo(db, "coA", now, all), { attendance: 2, attendanceDay: "2026-12-09", deadlines: 2, replacements: 1 })
    assert.deepEqual(await getHrTodo(db, "coA", now, { attendance: false, comfort: false }), { attendance: null, attendanceDay: null, deadlines: null, replacements: null })
    assert.deepEqual(await getHrTodo(db, "coB", now, all), { attendance: 0, attendanceDay: null, deadlines: 0, replacements: 0 })
  })
  it("chef d'équipe : seules les présences de son équipe, jamais les échéances ni les remplacements", async () => {
    assert.deepEqual(await getHrTodo(db, "coA", now, all, ["eM"]), { attendance: 1, attendanceDay: "2026-12-09", deadlines: null, replacements: null })
    assert.deepEqual(await getHrTodo(db, "coA", now, all, []), { attendance: 0, attendanceDay: null, deadlines: null, replacements: null })
    // Une semaine plus tard, le 9 est sorti de la fenêtre et les créneaux publiés des 14 et 15 y sont entrés.
    assert.deepEqual(await getHrTodo(db, "coA", t("2026-12-17T11:00:00Z"), all, ["eM"]), { attendance: 2, attendanceDay: "2026-12-14", deadlines: null, replacements: null })
    // Fin décembre : il ne reste que des brouillons dans la fenêtre, rien à valider.
    assert.equal((await getHrTodo(db, "coA", t("2026-12-30T11:00:00Z"), all, ["eM"])).attendance, 0)
  })
})
