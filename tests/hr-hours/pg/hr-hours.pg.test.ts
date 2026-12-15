/**
 * Heures RH, lot 1 : service sur une base PostgreSQL JETABLE, jeu SYNTHÉTIQUE. Contrats sans chevauchement, créneaux sans
 * chevauchement ni absence validée, publication de la semaine, vue de semaine, rapport d'heures, isolation entre sociétés,
 * bornes garanties en base. Aucun calcul de paie.
 * Exécution : TEST_PG_ADMIN_URL=postgresql://postgres@127.0.0.1:5432/postgres \
 *   sh tests/billing/pg/with-disposable-db.sh hr_hours npm run test:hr-hours:pg
 */
import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import { PrismaClient } from "@prisma/client"
import * as svc from "@/lib/hr-hours/hr-hours.service"
import { HR_HOURS_ERRORS, parseDay } from "@/lib/hr-hours/hr-hours.core"

const db = new PrismaClient()
const A = { companyId: "coA", userId: "uA" }
const B = { companyId: "coB", userId: "uB" }
const day = (s: string) => parseDay(s) as Date
const ok = <T>(r: { ok: true; value: T } | { ok: false; error: string }): T => { assert.ok(r.ok, r.ok ? "" : r.error); return (r as { ok: true; value: T }).value }
const cdi = { type: "CDI", startDate: "2026-09-01", endDate: "", weeklyHours: "35", hourlyRate: "12,50", monthlyBase: "" }
const slot = (d: string, start: string, end: string, pause = "") => ({ day: d, start, end, breakMinutes: pause, position: "Accueil", note: "" })

before(async () => {
  for (const sqlText of [
    `INSERT INTO companies(id,name,slug,"updatedAt") VALUES ('coA','A','a',now()),('coB','B','b',now())`,
    `INSERT INTO users(id,email,password,"updatedAt") VALUES ('uA','a@x.test','x',now()),('uA2','a2@x.test','x',now()),('uB','b@x.test','x',now())`,
    `INSERT INTO employees(id,"userId","companyId","firstName","lastName",role,"updatedAt") VALUES ('eA','uA','coA','Ana','Martin','ADMIN',now()),('eA2','uA2','coA','Léo','Petit','EMPLOYEE',now()),('eB','uB','coB','Bob','Durand','ADMIN',now())`,
    `INSERT INTO absences(id,"employeeId","companyId",type,status,"startDate","endDate","updatedAt") VALUES
      ('ab1','eA2','coA','VACATION','APPROVED','2026-09-10','2026-09-11',now()),
      ('ab2','eA2','coA','SICK','PENDING','2026-09-14','2026-09-14',now())`,
    `INSERT INTO timeclocks(id,"employeeId","companyId",date,"checkInAt","checkOutAt","updatedAt") VALUES
      ('t1','eA','coA','2026-09-07','2026-09-07T06:00:00Z','2026-09-07T15:00:00Z',now()),
      ('t2','eB','coB','2026-09-07','2026-09-07T06:00:00Z','2026-09-07T16:00:00Z',now())`,
  ]) await db.$executeRawUnsafe(sqlText)
})
after(() => db.$disconnect())

describe("contrats", () => {
  let first = ""
  it("création ; refus d'un second contrat sur la même période ; salarié d'une autre société introuvable", async () => {
    first = ok(await svc.createContract(db, A, "eA", cdi)).id
    assert.deepEqual(await svc.createContract(db, A, "eA", { ...cdi, startDate: "2027-01-01" }), { ok: false, error: HR_HOURS_ERRORS.contractOverlap })
    assert.deepEqual(await svc.createContract(db, A, "eB", cdi), { ok: false, error: HR_HOURS_ERRORS.employee })
    assert.deepEqual(await svc.createContract(db, B, "eA", cdi), { ok: false, error: HR_HOURS_ERRORS.employee })
    assert.deepEqual(await svc.createContract(db, A, "eA", { ...cdi, weeklyHours: "0" }), { ok: false, error: HR_HOURS_ERRORS.weekly })
  })
  it("date de fin, puis contrat suivant ; deux créations simultanées : une seule passe", async () => {
    assert.deepEqual(await svc.setContractEnd(db, A, first, "2026-08-31"), { ok: false, error: HR_HOURS_ERRORS.endDate })
    assert.deepEqual(await svc.setContractEnd(db, B, first, "2026-12-31"), { ok: false, error: HR_HOURS_ERRORS.contract })
    ok(await svc.setContractEnd(db, A, first, "2026-12-31"))
    const next = { ...cdi, startDate: "2027-01-01", weeklyHours: "24" }
    const both = await Promise.all([svc.createContract(db, A, "eA", next), svc.createContract(db, A, "eA", next)])
    assert.deepEqual(both.map((r) => r.ok).sort(), [false, true])
    assert.deepEqual(await svc.setContractEnd(db, A, first, ""), { ok: false, error: HR_HOURS_ERRORS.contractOverlap })
    const view = await svc.listContractsView(db, "coA")
    assert.deepEqual(view.contracts.map((c) => [c.employeeId, c.weeklyMinutes]), [["eA", 1440], ["eA", 2100]])
    assert.equal((await svc.listContractsView(db, "coB")).contracts.length, 0)
  })
  it("suppression bornée par la société ; journal d'activité écrit", async () => {
    const extra = ok(await svc.createContract(db, A, "eA2", { ...cdi, type: "CDD", endDate: "2026-12-31" })).id
    assert.deepEqual(await svc.deleteContract(db, B, extra), { ok: false, error: HR_HOURS_ERRORS.contract })
    ok(await svc.deleteContract(db, A, extra))
    assert.ok(await db.historyLog.count({ where: { companyId: "coA", entityType: "EmployeeContract" } }) >= 4)
    assert.equal(await db.historyLog.count({ where: { companyId: "coB", entityType: "EmployeeContract" } }), 0)
  })
})

describe("créneaux", () => {
  let monday = ""
  it("création en heure de Paris ; chevauchement et absence validée refusés ; absence en attente acceptée", async () => {
    const created = ok(await svc.createShift(db, A, "eA", slot("2026-09-07", "08:00", "17:00", "60")))
    monday = created.monday
    assert.equal(monday, "2026-09-07")
    const row = await db.workShift.findUniqueOrThrow({ where: { id: created.id } })
    assert.deepEqual([row.startAt.toISOString(), row.endAt.toISOString(), row.breakMinutes, row.status], ["2026-09-07T06:00:00.000Z", "2026-09-07T15:00:00.000Z", 60, "DRAFT"])
    assert.deepEqual(await svc.createShift(db, A, "eA", slot("2026-09-07", "16:00", "20:00")), { ok: false, error: HR_HOURS_ERRORS.shiftOverlap })
    ok(await svc.createShift(db, A, "eA", slot("2026-09-07", "17:00", "19:00")))
    assert.deepEqual(await svc.createShift(db, A, "eA2", slot("2026-09-10", "08:00", "12:00")), { ok: false, error: HR_HOURS_ERRORS.absent })
    ok(await svc.createShift(db, A, "eA2", slot("2026-09-14", "22:00", "06:00")))
    assert.deepEqual(await svc.createShift(db, A, "eB", slot("2026-09-07", "08:00", "12:00")), { ok: false, error: HR_HOURS_ERRORS.employee })
  })
  it("deux créations simultanées du même créneau : une seule passe", async () => {
    const both = await Promise.all([svc.createShift(db, A, "eA", slot("2026-09-08", "08:00", "12:00")), svc.createShift(db, A, "eA", slot("2026-09-08", "09:00", "13:00"))])
    assert.deepEqual(both.map((r) => r.ok).sort(), [false, true])
    assert.equal(await db.workShift.count({ where: { companyId: "coA", employeeId: "eA", startAt: { gte: new Date("2026-09-07T22:00:00Z"), lt: new Date("2026-09-08T22:00:00Z") } } }), 1)
  })
  it("vue de la semaine : jours locaux, contrat en vigueur, absences ; publication des brouillons de la semaine seulement", async () => {
    const v = await svc.getWeekView(db, "coA", day(monday))
    assert.deepEqual(v.employees.map((e) => e.id), ["eA", "eA2"])
    assert.equal(v.shifts.length, 3)
    assert.deepEqual(v.shifts.filter((s) => s.day === "2026-09-07").map((s) => [s.startMinute, s.endMinute, s.workMinutes]), [[480, 1020, 480], [1020, 1140, 120]])
    assert.deepEqual([...v.absentDays].sort(), ["eA2|2026-09-10", "eA2|2026-09-11"])
    assert.deepEqual(v.contracts.map((c) => c.weeklyMinutes), [2100])
    assert.equal(v.draftCount, 3)
    assert.deepEqual(await svc.publishWeek(db, A, "2026-09-08"), { ok: false, error: HR_HOURS_ERRORS.week })
    assert.deepEqual(await svc.publishWeek(db, B, monday), { ok: false, error: HR_HOURS_ERRORS.nothingToPublish })
    assert.equal(ok(await svc.publishWeek(db, A, monday)).count, 3)
    assert.deepEqual(await svc.publishWeek(db, A, monday), { ok: false, error: HR_HOURS_ERRORS.nothingToPublish })
    assert.equal(await db.workShift.count({ where: { companyId: "coA", status: "DRAFT" } }), 1, "le créneau de la semaine suivante reste en brouillon")
    assert.equal((await svc.getWeekView(db, "coB", day(monday))).shifts.length, 0)
  })
  it("le salarié voit ses créneaux publiés à venir, jamais un brouillon ni ceux d'un autre", async () => {
    const mine = await svc.listMyUpcomingShifts(db, "coA", "eA", new Date("2026-09-07T10:00:00Z"))
    assert.deepEqual(mine.map((s) => [s.day, s.startMinute, s.endMinute, s.workMinutes]).slice(0, 2), [["2026-09-07", 480, 1020, 480], ["2026-09-07", 1020, 1140, 120]], "le créneau en cours reste affiché")
    assert.equal(mine.length, 3)
    assert.ok(mine.every((s) => s.day <= "2026-09-08"))
    assert.equal((await svc.listMyUpcomingShifts(db, "coA", "eA", new Date("2026-09-08T12:00:00Z"))).length, 0, "un créneau terminé n'est plus proposé")
    assert.equal((await svc.listMyUpcomingShifts(db, "coA", "eA2", new Date("2026-09-07T10:00:00Z"))).length, 0, "le brouillon de la semaine suivante reste invisible")
    assert.equal((await svc.listMyUpcomingShifts(db, "coB", "eA", new Date("2026-09-07T10:00:00Z"))).length, 0, "borné par la société")
    assert.equal((await svc.listMyUpcomingShifts(db, "coA", "eA", new Date("2026-08-01T10:00:00Z"))).length, 0, "pas au-delà de 28 jours")
  })
  it("suppression bornée par la société", async () => {
    const s = await db.workShift.findFirstOrThrow({ where: { companyId: "coA", employeeId: "eA2" } })
    assert.deepEqual(await svc.deleteShift(db, B, s.id), { ok: false, error: HR_HOURS_ERRORS.shift })
    assert.equal(await db.workShift.count({ where: { id: s.id } }), 1)
  })
})

describe("rapport d'heures", () => {
  it("septembre : prévu, nuit, pointé, salariés de la société seulement", async () => {
    const r = await svc.getHoursReport(db, "coA", day("2026-09-01"), day("2026-09-30"))
    assert.deepEqual(r.mondays, ["2026-08-31", "2026-09-07", "2026-09-14", "2026-09-21", "2026-09-28"])
    const by = Object.fromEntries(r.rows.map((x) => [x.employee.id, x]))
    assert.deepEqual(Object.keys(by).sort(), ["eA", "eA2"])
    assert.deepEqual([by.eA.plannedMinutes, by.eA.plannedDays, by.eA.overtimeMinutes, by.eA.nightMinutes, by.eA.workedMinutes], [480 + 120 + 240, 2, 0, 0, 540])
    assert.equal(by.eA.contract?.weeklyMinutes, 2100)
    assert.deepEqual([by.eA2.plannedMinutes, by.eA2.nightMinutes, by.eA2.contract, by.eA2.gapMinutes], [480, 480, null, null])
    assert.equal((await svc.getHoursReport(db, "coB", day("2026-09-01"), day("2026-09-30"))).rows.every((x) => x.plannedMinutes === 0), true)
  })
})

describe("garanties en base", () => {
  it("bornes refusées même sans passer par le service", async () => {
    const base = { companyId: "coA", employeeId: "eA", createdById: "uA" }
    await assert.rejects(db.workShift.create({ data: { ...base, startAt: new Date("2026-10-01T10:00:00Z"), endAt: new Date("2026-10-01T09:00:00Z") } }))
    await assert.rejects(db.workShift.create({ data: { ...base, startAt: new Date("2026-10-01T00:00:00Z"), endAt: new Date("2026-10-01T17:00:00Z") } }))
    await assert.rejects(db.employeeContract.create({ data: { ...base, type: "CDI", startDate: day("2028-01-01"), weeklyMinutes: 0 } }))
    await assert.rejects(db.workShift.create({ data: { ...base, employeeId: "eB", startAt: new Date("2026-10-01T08:00:00Z"), endAt: new Date("2026-10-01T09:00:00Z") } }), "salarié d'une autre société")
  })
})
