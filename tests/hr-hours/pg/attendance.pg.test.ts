/**
 * Heures RH, lot 3 : service du pointage et des présences sur une base PostgreSQL JETABLE, jeu SYNTHÉTIQUE. Allers-retours,
 * double appui simultané, reprise du pointage existant, corrections tracées, validation, tablette et code personnel,
 * isolation entre sociétés, bornes garanties en base.
 * Exécution : TEST_PG_ADMIN_URL=postgresql://postgres@127.0.0.1:5432/postgres \
 *   sh tests/billing/pg/with-disposable-db.sh hr_attendance npm run test:hr-attendance:pg
 */
import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import { PrismaClient } from "@prisma/client"
import { parseDay } from "@/lib/hr-hours/hr-hours.core"
import { ATTENDANCE_ERRORS } from "@/lib/hr-hours/attendance.core"
import * as svc from "@/lib/hr-hours/attendance.service"
import { getHoursReport } from "@/lib/hr-hours/hr-hours.service"

const db = new PrismaClient()
const A = { companyId: "coA", userId: "uA" }
const B = { companyId: "coB", userId: "uB" }
const t = (iso: string) => new Date(iso)
const day = (d: string) => parseDay(d) as Date
// Fuseau par défaut (Europe/Paris, UTC+1 en décembre). Lundi 7 décembre 2026.
const D7 = day("2026-12-07")
const phone = (companyId: string, employeeId: string, iso: string) => svc.punchFromPhone(db, { companyId, employeeId, position: { lat: 48.85, lng: 2.35 } }, t(iso))
const events = (employeeId: string, d: Date) => db.timeclockEvent.findMany({ where: { employeeId, day: d }, orderBy: { at: "asc" } })
const summary = (employeeId: string, d: Date) => db.timeclock.findUnique({ where: { employeeId_date: { employeeId, date: d } } })
const rejects = (p: Promise<unknown>, pattern: RegExp) => assert.rejects(p, (e: Error) => pattern.test(e.message))
const refused = (r: { ok: boolean; error?: string }, error: string) => assert.deepEqual(r, { ok: false, error })

before(async () => {
  for (const sqlText of [
    `INSERT INTO companies(id,name,slug,"updatedAt") VALUES ('coA','A','a',now()),('coB','B','b',now())`,
    `INSERT INTO users(id,email,password,"updatedAt") VALUES ('uA','a@x.test','x',now()),('uA2','a2@x.test','x',now()),('uA3','a3@x.test','x',now()),('uB','b@x.test','x',now())`,
    `INSERT INTO employees(id,"userId","companyId","firstName","lastName",role,"updatedAt") VALUES ('eA','uA','coA','Ana','Martin','ADMIN',now()),('eA2','uA2','coA','Léo','Petit','EMPLOYEE',now()),('eA3','uA3','coA','Zoé','Roux','EMPLOYEE',now()),('eB','uB','coB','Bob','Durand','ADMIN',now())`,
    // Créneaux publiés d'Ana : lundi 7 et vendredi 4, 08:00–17:00 heure de Paris, une heure de pause. Brouillon ignoré.
    `INSERT INTO work_shifts(id,"companyId","employeeId","startAt","endAt","breakMinutes",status,"createdById","updatedAt") VALUES
      ('s1','coA','eA','2026-12-07T07:00:00Z','2026-12-07T16:00:00Z',60,'PUBLISHED','uA',now()),
      ('s2','coA','eA','2026-12-04T07:00:00Z','2026-12-04T16:00:00Z',60,'PUBLISHED','uA',now()),
      ('s3','coA','eA3','2026-12-04T07:00:00Z','2026-12-04T16:00:00Z',0,'DRAFT','uA',now())`,
    `INSERT INTO absences(id,"employeeId","companyId",type,status,"startDate","endDate","updatedAt") VALUES ('ab1','eA2','coA','SICK','APPROVED','2026-12-04','2026-12-04',now())`,
    // Pointage fait AVANT l'activation du lot : une ligne de résumé, aucun badgeage.
    `INSERT INTO timeclocks(id,"employeeId","companyId",date,"checkInAt","checkInLat","checkInLng","checkOutAt","updatedAt") VALUES ('tc1','eA3','coA','2026-12-07','2026-12-07T06:00:00Z',48.8,2.3,'2026-12-07T10:00:00Z',now())`,
  ]) await db.$executeRawUnsafe(sqlText)
})
after(() => db.$disconnect())

describe("badgeage au téléphone", () => {
  it("arrivée, départ, arrivée, départ : le sens est décidé par le service ; double appui refusé", async () => {
    const r1 = await phone("coA", "eA", "2026-12-07T07:00:00Z")
    assert.deepEqual(r1, { ok: true, value: { direction: "IN", at: t("2026-12-07T07:00:00Z"), day: "2026-12-07", time: "08:00" } })
    refused(await phone("coA", "eA", "2026-12-07T07:00:30Z"), ATTENDANCE_ERRORS.double)
    for (const [iso, direction] of [["2026-12-07T11:00:00Z", "OUT"], ["2026-12-07T12:00:00Z", "IN"], ["2026-12-07T16:00:00Z", "OUT"]] as const) {
      const r = await phone("coA", "eA", iso)
      assert.ok(r.ok && r.value.direction === direction, iso)
    }
    const list = await events("eA", D7)
    assert.deepEqual(list.map((e) => [e.direction, e.source, e.lat, e.kioskId]), [["IN", "PHONE", 48.85, null], ["OUT", "PHONE", 48.85, null], ["IN", "PHONE", 48.85, null], ["OUT", "PHONE", 48.85, null]])
  })
  it("le résumé du jour suit : première arrivée, dernier départ ; une seule ligne", async () => {
    const s = await summary("eA", D7)
    assert.deepEqual([s?.checkInAt?.toISOString(), s?.checkOutAt?.toISOString(), s?.checkInLat], ["2026-12-07T07:00:00.000Z", "2026-12-07T16:00:00.000Z", 48.85])
    assert.equal(await db.timeclock.count({ where: { employeeId: "eA" } }), 1)
  })
  it("état du jour du salarié : quatre badgeages, 8 heures faites, prochaine écriture = arrivée", async () => {
    const mine = await svc.getMyDay(db, "coA", "eA", t("2026-12-07T16:30:00Z"))
    assert.deepEqual([mine.day, mine.next, mine.workedMinutes, mine.validated, mine.punches.map((p) => p.time)], ["2026-12-07", "IN", 480, false, ["08:00", "12:00", "13:00", "17:00"]])
  })
  it("deux appuis au même instant : un seul badgeage enregistré", async () => {
    const both = await Promise.all([phone("coA", "eA2", "2026-12-07T07:00:00Z"), phone("coA", "eA2", "2026-12-07T07:00:00Z")])
    assert.deepEqual(both.map((r) => r.ok).sort(), [false, true])
    assert.equal(both.find((r) => !r.ok)?.error, ATTENDANCE_ERRORS.double)
    assert.equal(await db.timeclockEvent.count({ where: { employeeId: "eA2" } }), 1)
  })
  it("travail de nuit : le départ après minuit reste rattaché au jour de l'arrivée", async () => {
    assert.ok((await phone("coA", "eA2", "2026-12-07T21:00:00Z")).ok)
    assert.ok((await phone("coA", "eA2", "2026-12-07T21:30:00Z")).ok)
    const night = await svc.getMyDay(db, "coA", "eA2", t("2026-12-08T02:00:00Z"))
    assert.deepEqual([night.day, night.next, night.punches.length], ["2026-12-08", "OUT", 3], "les badgeages de la veille restent affichés")
    const out = await phone("coA", "eA2", "2026-12-08T03:00:00Z")
    assert.deepEqual(out.ok && [out.value.direction, out.value.day, out.value.time], ["OUT", "2026-12-07", "04:00"])
    assert.equal((await events("eA2", D7)).length, 4)
    assert.equal((await events("eA2", day("2026-12-08"))).length, 0)
    assert.equal((await summary("eA2", D7))?.checkOutAt?.toISOString(), "2026-12-08T03:00:00.000Z")
  })
  it("reprise : le pointage d'avant l'activation devient deux badgeages, puis la suite s'enchaîne", async () => {
    const r = await phone("coA", "eA3", "2026-12-07T11:00:00Z")
    assert.ok(r.ok && r.value.direction === "IN")
    assert.deepEqual((await events("eA3", D7)).map((e) => [e.direction, e.at.toISOString(), e.lat]), [["IN", "2026-12-07T06:00:00.000Z", 48.8], ["OUT", "2026-12-07T10:00:00.000Z", null], ["IN", "2026-12-07T11:00:00.000Z", 48.85]])
    const s = await summary("eA3", D7)
    assert.deepEqual([s?.id, s?.checkInAt?.toISOString(), s?.checkOutAt], ["tc1", "2026-12-07T06:00:00.000Z", null])
  })
  it("isolation : la fiche d'une autre société, ou inactive, est introuvable", async () => {
    refused(await phone("coA", "eB", "2026-12-07T12:00:00Z"), ATTENDANCE_ERRORS.employee)
    refused(await phone("coB", "eA", "2026-12-07T18:00:00Z"), ATTENDANCE_ERRORS.employee)
    assert.equal(await db.timeclockEvent.count({ where: { companyId: "coB" } }), 0)
  })
})

describe("corrections par un responsable", () => {
  const now = t("2026-12-08T10:00:00Z")
  const manual = { day: "2026-12-06", time: "08:00", direction: "IN", reason: "Oubli de badge", nextDay: false }
  let outId = ""
  it("saisie manuelle tracée ; doublon à la même minute refusé ; autre société introuvable", async () => {
    const r = await svc.addManualPunch(db, A, "eA", manual, now)
    assert.ok(r.ok)
    const out = await svc.addManualPunch(db, A, "eA", { ...manual, time: "12:00", direction: "OUT" }, now)
    assert.ok(out.ok)
    outId = out.value.id
    refused(await svc.addManualPunch(db, A, "eA", manual, now), ATTENDANCE_ERRORS.duplicate)
    refused(await svc.addManualPunch(db, A, "eB", manual, now), ATTENDANCE_ERRORS.employee)
    refused(await svc.addManualPunch(db, B, "eA", manual, now), ATTENDANCE_ERRORS.employee)
    refused(await svc.addManualPunch(db, A, "eA", { ...manual, reason: "" }, now), ATTENDANCE_ERRORS.reason)
    const list = await events("eA", day("2026-12-06"))
    assert.deepEqual(list.map((e) => [e.direction, e.source, e.note, e.createdById, e.at.toISOString()]), [["IN", "MANUAL", "Oubli de badge", "uA", "2026-12-06T07:00:00.000Z"], ["OUT", "MANUAL", "Oubli de badge", "uA", "2026-12-06T11:00:00.000Z"]])
    assert.equal((await summary("eA", day("2026-12-06")))?.checkOutAt?.toISOString(), "2026-12-06T11:00:00.000Z")
    assert.equal(await db.historyLog.count({ where: { companyId: "coA", entityType: "TimeclockEvent", action: "CREATED" } }), 2)
  })
  it("annulation motivée : le badgeage reste en base, le résumé est recalculé ; pas deux fois, pas par une autre société", async () => {
    refused(await svc.voidPunch(db, B, outId, "Erreur", now), ATTENDANCE_ERRORS.punch)
    refused(await svc.voidPunch(db, A, outId, "", now), ATTENDANCE_ERRORS.reason)
    assert.deepEqual(await svc.voidPunch(db, A, outId, "Erreur de saisie", now), { ok: true, value: undefined })
    refused(await svc.voidPunch(db, A, outId, "Erreur de saisie", now), ATTENDANCE_ERRORS.punch)
    const kept = await db.timeclockEvent.findUnique({ where: { id: outId } })
    assert.deepEqual([kept?.voidedById, kept?.voidReason, kept?.voidedAt?.toISOString()], ["uA", "Erreur de saisie", now.toISOString()])
    assert.equal((await summary("eA", day("2026-12-06")))?.checkOutAt, null)
    assert.equal(await db.historyLog.count({ where: { companyId: "coA", entityType: "TimeclockEvent", action: "UPDATED" } }), 1)
  })
})

describe("présences", () => {
  const now = t("2026-12-08T10:00:00Z")
  it("vue du lundi : présent au planning, présent hors planning, départ manquant", async () => {
    const v = await svc.getAttendanceView(db, "coA", D7, now)
    assert.deepEqual(v.rows.map((r) => [r.employee.id, r.assessment.suggestion, r.assessment.plannedMinutes, r.assessment.workedMinutes, r.assessment.flags]), [
      ["eA", "PRESENT", 480, 480, []],
      ["eA2", "PRESENT", 0, 1170, ["UNPLANNED"]],
      ["eA3", "PRESENT", 0, 240, ["MISSING_OUT", "UNPLANNED"]],
    ])
    assert.deepEqual(v.counts, { toValidate: 2, validated: 0, blocked: 1 })
    assert.deepEqual(v.rows[0].shifts, [{ start: "08:00", end: "17:00" }])
    assert.equal(v.rows[1].punches[3].nextDay, true)
    assert.equal((await svc.getAttendanceView(db, "coB", D7, now)).rows.every((r) => r.punches.length === 0), true)
  })
  it("validation groupée : les journées prêtes seulement ; rien à refaire ensuite", async () => {
    refused(await svc.validateAllReady(db, A, "2026-12-08", now), ATTENDANCE_ERRORS.bulkToday)
    refused(await svc.validateAllReady(db, A, "2026-12-09", now), ATTENDANCE_ERRORS.futureDay)
    assert.deepEqual(await svc.validateAllReady(db, A, "2026-12-07", now), { ok: true, value: { validated: 2, left: 1 } })
    refused(await svc.validateAllReady(db, A, "2026-12-07", now), ATTENDANCE_ERRORS.noneReady)
    refused(await svc.validateAttendance(db, A, "eA3", { day: "2026-12-07", status: "PRESENT", note: "" }, now), ATTENDANCE_ERRORS.missingOut)
    const saved = await db.attendanceDay.findMany({ where: { day: D7 }, orderBy: { employeeId: "asc" } })
    assert.deepEqual(saved.map((s) => [s.employeeId, s.status, s.plannedMinutes, s.workedMinutes, s.lateMinutes, s.validatedById]), [["eA", "PRESENT", 480, 480, 0, "uA"], ["eA2", "PRESENT", 0, 1170, 0, "uA"]])
  })
  it("journée validée : plus aucune correction ; annuler la validation la rouvre", async () => {
    refused(await svc.addManualPunch(db, A, "eA", { day: "2026-12-07", time: "18:00", direction: "IN", reason: "x", nextDay: false }, now), ATTENDANCE_ERRORS.validated)
    const first = (await events("eA", D7))[0]
    refused(await svc.voidPunch(db, A, first.id, "x", now), ATTENDANCE_ERRORS.validated)
    refused(await svc.unvalidateAttendance(db, B, "eA", "2026-12-07"), ATTENDANCE_ERRORS.notValidated)
    assert.deepEqual(await svc.unvalidateAttendance(db, A, "eA", "2026-12-07"), { ok: true, value: undefined })
    refused(await svc.unvalidateAttendance(db, A, "eA", "2026-12-07"), ATTENDANCE_ERRORS.notValidated)
    assert.deepEqual(await svc.validateAttendance(db, A, "eA", { day: "2026-12-07", status: "LATE", note: "Bouchons signalés" }, now), { ok: true, value: undefined })
    const again = await db.attendanceDay.findUnique({ where: { employeeId_day: { employeeId: "eA", day: D7 } } })
    assert.deepEqual([again?.status, again?.note], ["LATE", "Bouchons signalés"])
  })
  it("badgeage au téléphone refusé sur une journée déjà validée", async () => {
    assert.ok((await phone("coA", "eA2", "2026-12-08T07:00:00Z")).ok)
    assert.ok((await phone("coA", "eA2", "2026-12-08T08:00:00Z")).ok)
    assert.deepEqual(await svc.validateAttendance(db, A, "eA2", { day: "2026-12-08", status: "", note: "" }, now), { ok: true, value: undefined })
    refused(await phone("coA", "eA2", "2026-12-08T10:05:00Z"), ATTENDANCE_ERRORS.validated)
    assert.equal((await svc.getMyDay(db, "coA", "eA2", t("2026-12-08T10:05:00Z"))).validated, true)
  })
  it("vendredi : absent (créneau publié sans badgeage), absence justifiée, rien à valider ; saisies refusées", async () => {
    const v = await svc.getAttendanceView(db, "coA", day("2026-12-04"), now)
    assert.deepEqual(v.rows.map((r) => [r.employee.id, r.assessment.suggestion, r.excused]), [["eA", "ABSENT", false], ["eA2", "EXCUSED", true], ["eA3", null, false]])
    assert.deepEqual(await svc.validateAttendance(db, A, "eA", { day: "2026-12-04", status: "", note: "" }, now), { ok: true, value: undefined })
    assert.deepEqual(await svc.validateAttendance(db, A, "eA2", { day: "2026-12-04", status: "", note: "" }, now), { ok: true, value: undefined })
    refused(await svc.validateAttendance(db, A, "eA3", { day: "2026-12-04", status: "", note: "" }, now), ATTENDANCE_ERRORS.nothingToValidate)
    refused(await svc.validateAttendance(db, A, "eA", { day: "2026-12-09", status: "", note: "" }, now), ATTENDANCE_ERRORS.futureDay)
    refused(await svc.validateAttendance(db, A, "eA", { day: "2026-12-04", status: "PARTI", note: "" }, now), ATTENDANCE_ERRORS.status)
    refused(await svc.validateAttendance(db, A, "eA", { day: "2026-12-04", status: "", note: "x".repeat(301) }, now), ATTENDANCE_ERRORS.note)
    refused(await svc.validateAttendance(db, A, "eB", { day: "2026-12-04", status: "ABSENT", note: "" }, now), ATTENDANCE_ERRORS.employee)
    assert.deepEqual((await db.attendanceDay.findMany({ where: { day: day("2026-12-04") }, orderBy: { employeeId: "asc" } })).map((s) => s.status), ["ABSENT", "EXCUSED"])
    assert.equal(await db.attendanceDay.count({ where: { companyId: "coB" } }), 0)
  })
})

describe("tablette et code personnel", () => {
  let token = "", kiosk: svc.KioskIdentity
  it("enregistrement : jeton rendu une fois, seule son empreinte est stockée", async () => {
    refused(await svc.registerKiosk(db, A, ""), ATTENDANCE_ERRORS.kioskName)
    const r = await svc.registerKiosk(db, A, "Atelier")
    assert.ok(r.ok)
    token = r.value.token
    assert.match(token, /^[A-Za-z0-9_-]{43}$/)
    const row = await db.kioskDevice.findUnique({ where: { id: r.value.id } })
    assert.equal(row?.keyHash, svc.hashKioskToken(token))
    assert.ok(!JSON.stringify(row).includes(token))
    assert.ok(!JSON.stringify(await db.historyLog.findMany({ where: { entityType: "KioskDevice" } })).includes(token))
  })
  it("reconnaissance par le jeton ; jeton inconnu ou mal formé : rien", async () => {
    const found = await svc.kioskFromToken(db, token, t("2026-12-09T06:55:00Z"))
    assert.deepEqual([found?.companyId, found?.name], ["coA", "Atelier"])
    kiosk = found as svc.KioskIdentity
    assert.equal((await db.kioskDevice.findUnique({ where: { id: kiosk.id } }))?.lastSeenAt?.toISOString(), "2026-12-09T06:55:00.000Z")
    for (const bad of [undefined, "", "x".repeat(43), `${token}x`, "' OR 1=1 --"]) assert.equal(await svc.kioskFromToken(db, bad, t("2026-12-09T06:55:00Z")), null)
  })
  it("code personnel : empreinte seulement ; code trop simple ou salarié d'une autre société refusés", async () => {
    refused(await svc.setPin(db, A, "eA", "1234"), ATTENDANCE_ERRORS.pinWeak)
    refused(await svc.setPin(db, A, "eA", "12"), ATTENDANCE_ERRORS.pin)
    refused(await svc.setPin(db, A, "eB", "4827"), ATTENDANCE_ERRORS.employee)
    assert.deepEqual(await svc.setPin(db, A, "eA", "4827"), { ok: true, value: undefined })
    const row = await db.employeeKioskPin.findUnique({ where: { employeeId: "eA" } })
    assert.match(row?.pinHash ?? "", /^\$2[aby]\$10\$/)
    assert.ok(!JSON.stringify(await db.historyLog.findMany({ where: { entityType: "EmployeeKioskPin" } })).includes("4827"))
    assert.deepEqual(await svc.kioskRoster(db, "coA"), [{ id: "eA", label: "Ana M." }])
    assert.deepEqual(await svc.kioskRoster(db, "coB"), [])
    const view = await svc.getKioskAdminView(db, "coA", t("2026-12-09T06:55:00Z"))
    assert.deepEqual(view.employees.map((e) => [e.id, e.hasPin, e.locked]), [["eA", true, false], ["eA2", false, false], ["eA3", false, false]])
    assert.deepEqual(view.kiosks.map((k) => k.name), ["Atelier"])
  })
  it("badgeage sur tablette avec le bon code ; salarié sans code ou d'une autre société : même refus qu'un code faux", async () => {
    const r = await svc.punchFromKiosk(db, kiosk, "eA", "4827", t("2026-12-09T07:00:00Z"))
    assert.deepEqual(r.ok && [r.value.direction, r.value.time, r.value.label], ["IN", "08:00", "Ana"])
    const [e] = await events("eA", day("2026-12-09"))
    assert.deepEqual([e.source, e.kioskId, e.lat], ["KIOSK", kiosk.id, null])
    refused(await svc.punchFromKiosk(db, kiosk, "eA2", "4827", t("2026-12-09T07:01:00Z")), ATTENDANCE_ERRORS.wrongPin)
    refused(await svc.punchFromKiosk(db, kiosk, "eB", "4827", t("2026-12-09T07:01:00Z")), ATTENDANCE_ERRORS.wrongPin)
  })
  it("cinq codes faux d'affilée : blocage de 15 minutes, même avec le bon code ; puis déblocage", async () => {
    for (let i = 0; i < 4; i++) refused(await svc.punchFromKiosk(db, kiosk, "eA", "9999", t("2026-12-09T08:00:00Z")), ATTENDANCE_ERRORS.wrongPin)
    refused(await svc.punchFromKiosk(db, kiosk, "eA", "abcd", t("2026-12-09T08:00:00Z")), ATTENDANCE_ERRORS.locked)
    refused(await svc.punchFromKiosk(db, kiosk, "eA", "4827", t("2026-12-09T08:10:00Z")), ATTENDANCE_ERRORS.locked)
    assert.equal((await svc.getKioskAdminView(db, "coA", t("2026-12-09T08:10:00Z"))).employees[0].locked, true)
    const r = await svc.punchFromKiosk(db, kiosk, "eA", "4827", t("2026-12-09T08:16:00Z"))
    assert.ok(r.ok && r.value.direction === "OUT")
    assert.equal((await events("eA", day("2026-12-09"))).length, 2)
    const row = await db.employeeKioskPin.findUnique({ where: { employeeId: "eA" } })
    assert.deepEqual([row?.failedAttempts, row?.lockedUntil], [0, null])
  })
  it("tablette retirée : plus reconnue ; retrait impossible depuis une autre société ; code retiré", async () => {
    refused(await svc.revokeKiosk(db, B, kiosk.id, t("2026-12-09T09:00:00Z")), ATTENDANCE_ERRORS.kioskUnknown)
    assert.deepEqual(await svc.revokeKiosk(db, A, kiosk.id, t("2026-12-09T09:00:00Z")), { ok: true, value: undefined })
    refused(await svc.revokeKiosk(db, A, kiosk.id, t("2026-12-09T09:00:00Z")), ATTENDANCE_ERRORS.kioskUnknown)
    assert.equal(await svc.kioskFromToken(db, token, t("2026-12-09T09:01:00Z")), null)
    refused(await svc.clearPin(db, B, "eA"), ATTENDANCE_ERRORS.employee)
    assert.deepEqual(await svc.clearPin(db, A, "eA"), { ok: true, value: undefined })
    assert.deepEqual(await svc.kioskRoster(db, "coA"), [])
  })
})

describe("bornes garanties en base", () => {
  const base = { companyId: "coA", employeeId: "eA3", at: t("2026-12-10T07:00:00Z"), day: day("2026-12-10"), direction: "IN" as const }
  it("badgeage : source et tablette cohérentes, saisie manuelle et annulation tracées, position bornée", async () => {
    await rejects(db.timeclockEvent.create({ data: { ...base, source: "KIOSK" } }), /timeclock_events_kiosk_source|check constraint/i)
    await rejects(db.timeclockEvent.create({ data: { ...base, source: "MANUAL" } }), /timeclock_events_manual_traced|check constraint/i)
    await rejects(db.timeclockEvent.create({ data: { ...base, source: "PHONE", lat: 91, lng: 0 } }), /timeclock_events_position_bound|check constraint/i)
    await rejects(db.timeclockEvent.create({ data: { ...base, source: "PHONE", lat: 48 } }), /timeclock_events_position_bound|check constraint/i)
    await rejects(db.timeclockEvent.create({ data: { ...base, source: "PHONE", voidedAt: base.at } }), /timeclock_events_void_traced|check constraint/i)
    await rejects(db.timeclockEvent.create({ data: { ...base, source: "PHONE", companyId: "coB" } }), /Foreign key constraint/)
    await rejects(db.timeclockEvent.create({ data: { ...base, source: "KIOSK", kioskId: "inconnue" } }), /Foreign key constraint/)
  })
  it("tablette, code, présence : forme de l'empreinte, unicité, minutes bornées, salarié et société cohérents", async () => {
    await rejects(db.kioskDevice.create({ data: { companyId: "coA", name: "X", keyHash: "abc", createdById: "uA" } }), /kiosk_devices_key_shape|check constraint/i)
    await rejects(db.kioskDevice.create({ data: { companyId: "coA", name: "", keyHash: "a".repeat(64), createdById: "uA" } }), /kiosk_devices_name_bound|check constraint/i)
    await rejects(db.employeeKioskPin.create({ data: { employeeId: "eA2", companyId: "coB", pinHash: "x", updatedById: "uA" } }), /Foreign key constraint/)
    const d = { companyId: "coA", employeeId: "eA", status: "PRESENT" as const, plannedMinutes: 0, workedMinutes: 0, lateMinutes: 0, validatedById: "uA", validatedAt: base.at }
    await rejects(db.attendanceDay.create({ data: { ...d, day: D7 } }), /Unique constraint/)
    await rejects(db.attendanceDay.create({ data: { ...d, day: base.day, workedMinutes: 2881 } }), /attendance_days_minutes_bound|check constraint/i)
    await rejects(db.attendanceDay.create({ data: { ...d, day: base.day, note: "" } }), /attendance_days_note_bound|check constraint/i)
    await rejects(db.attendanceDay.create({ data: { ...d, day: base.day, companyId: "coB" } }), /Foreign key constraint/)
    await rejects(db.$executeRawUnsafe(`DELETE FROM employees WHERE id = 'eA'`), /foreign key|violates/i)
  })
})

describe("rapport d'heures", () => {
  it("lot allumé : les allers-retours comptent, pauses exclues ; lot éteint : résumé du jour comme avant", async () => {
    const worked = async () => (await getHoursReport(db, "coA", D7, D7)).rows.find((r) => r.employee.id === "eA")?.workedMinutes
    const saved = { hours: process.env.HR_HOURS_ENABLED, attendance: process.env.HR_ATTENDANCE_ENABLED }
    try {
      process.env.HR_HOURS_ENABLED = "true"
      delete process.env.HR_ATTENDANCE_ENABLED
      assert.equal(await worked(), 540, "08:00 → 17:00 d'un bloc")
      process.env.HR_ATTENDANCE_ENABLED = "true"
      assert.equal(await worked(), 480, "08:00 → 12:00 puis 13:00 → 17:00")
    } finally {
      for (const [k, v] of [["HR_HOURS_ENABLED", saved.hours], ["HR_ATTENDANCE_ENABLED", saved.attendance]] as const) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
    }
    const { pairs, coveredDays } = await svc.punchPairsForReport(db, "coB", D7, D7)
    assert.deepEqual([pairs.length, coveredDays.size], [0, 0])
  })
})
