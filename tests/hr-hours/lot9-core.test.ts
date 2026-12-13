/**
 * Heures RH, lot 9 : règles pures. Demi-journées dans la pré-paie, mois ouverts à la demande d'acompte du salarié,
 * évolution des effectifs. Données synthétiques uniquement, aucune base.
 */
import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { parseDay } from "@/lib/hr-hours/hr-hours.core"
import { computePrepay, daysPlain, toCsv, type AbsenceFact, type PrepayLine } from "@/lib/payroll-prep/prepay.core"
import { MAX_PENDING_SELF_ADVANCES, advanceMonths, elementValues, selfAdvanceMonths } from "@/lib/payroll-prep/payroll-detail.core"
import { headcountByMonth, headcountFact, headcountMonthName } from "@/lib/hr-hours/headcount.core"

const day = (d: string) => parseDay(d) as Date
const EMP = [{ id: "e1", firstName: "Ana", lastName: "Martin", active: true }]
const abs = (id: string, from: string, to: string, extra: Partial<AbsenceFact> = {}): AbsenceFact => ({ id, employeeId: "e1", type: "VACATION", status: "APPROVED", startDate: day(from), endDate: day(to), ...extra })
const clock = (d: string) => ({ employeeId: "e1", date: day(d), checkInAt: new Date(`${d}T07:00:00Z`), checkOutAt: new Date(`${d}T11:00:00Z`) })
const run = (absences: AbsenceFact[], days: string[] = []) => computePrepay(2026, 12, { employees: EMP, timeclocks: days.map(clock), absences, variables: [] })

describe("pré-paie : demi-journées", () => {
  it("sans demi-journée, le décompte est celui d'avant (jours entiers)", () => {
    const r = run([abs("a", "2026-12-07", "2026-12-09")])
    assert.equal(r.lines[0].absenceDays.VACATION, 3)
  })
  it("après-midi seulement le premier jour, matin seulement le dernier : 0,5 chacun", () => {
    assert.equal(run([abs("a", "2026-12-07", "2026-12-07", { startsAfternoon: true })]).lines[0].absenceDays.VACATION, 0.5)
    assert.equal(run([abs("a", "2026-12-07", "2026-12-07", { endsAtNoon: true })]).lines[0].absenceDays.VACATION, 0.5)
    assert.equal(run([abs("a", "2026-12-07", "2026-12-09", { startsAfternoon: true, endsAtNoon: true })]).lines[0].absenceDays.VACATION, 2)
  })
  it("demi-journée posée un samedi ou hors du mois : rien à compter", () => {
    assert.equal(run([abs("a", "2026-12-05", "2026-12-05", { startsAfternoon: true })]).lines[0].absenceDays.VACATION, 0)
    assert.equal(run([abs("a", "2026-11-30", "2026-12-01", { startsAfternoon: true })]).lines[0].absenceDays.VACATION, 1)
  })
  it("deux demi-journées du même jour font un jour, réparti par type ; jamais plus d'un jour", () => {
    const l = run([abs("a", "2026-12-07", "2026-12-07", { endsAtNoon: true }), abs("b", "2026-12-07", "2026-12-07", { startsAfternoon: true, type: "SICK" })]).lines[0]
    assert.deepEqual([l.absenceDays.VACATION, l.absenceDays.SICK], [0.5, 0.5])
    const m = run([abs("a", "2026-12-07", "2026-12-07", { endsAtNoon: true }), abs("b", "2026-12-07", "2026-12-07", { type: "SICK" })]).lines[0]
    assert.deepEqual([m.absenceDays.VACATION, m.absenceDays.SICK], [0.5, 0.5])
    const n = run([abs("a", "2026-12-07", "2026-12-07"), abs("b", "2026-12-07", "2026-12-07", { startsAfternoon: true, type: "SICK" })]).lines[0]
    assert.deepEqual([n.absenceDays.VACATION, n.absenceDays.SICK], [1, 0])
  })
  it("pointage le jour d'une demi-journée : normal ; le jour d'une absence entière : signalé", () => {
    assert.deepEqual(run([abs("a", "2026-12-07", "2026-12-07", { startsAfternoon: true })], ["2026-12-07"]).anomalies, [])
    assert.deepEqual(run([abs("a", "2026-12-07", "2026-12-07")], ["2026-12-07"]).anomalies.map((a) => a.code), ["WORK_ON_ABSENCE"])
    const both = run([abs("a", "2026-12-07", "2026-12-07", { endsAtNoon: true }), abs("b", "2026-12-07", "2026-12-07", { startsAfternoon: true })], ["2026-12-07"])
    assert.deepEqual(both.anomalies.map((a) => a.code), ["WORK_ON_ABSENCE"])
  })
  it("une demi-journée en attente reste un contrôle bloquant", () => {
    const r = run([abs("a", "2026-12-07", "2026-12-07", { startsAfternoon: true, status: "PENDING" })])
    assert.deepEqual(r.anomalies.map((a) => [a.code, a.blocking]), [["PENDING_ABSENCE", true]])
    assert.equal(r.lines[0].absenceDays.VACATION, 0)
  })
  it("écriture à la française dans le fichier et dans l'export de paie ; les entiers ne changent pas", () => {
    assert.deepEqual([daysPlain(0), daysPlain(3), daysPlain(0.5), daysPlain(2.5)], ["0", "3", "0,5", "2,5"])
    const l: PrepayLine = run([abs("a", "2026-12-07", "2026-12-08", { startsAfternoon: true })]).lines[0]
    assert.match(toCsv([l]), /;1,5;0;0;0;0;/)
    assert.deepEqual(elementValues(l), [{ element: "ABS_VACATION", value: "1,5" }])
    const whole = run([abs("a", "2026-12-07", "2026-12-08")]).lines[0]
    assert.deepEqual(elementValues(whole), [{ element: "ABS_VACATION", value: "2" }])
  })
})

describe("acompte demandé par le salarié", () => {
  it("mois en cours puis mois suivant, passage d'année compris ; plus étroit que le choix du responsable", () => {
    assert.deepEqual(selfAdvanceMonths(day("2026-12-08")), ["2026-12", "2027-01"])
    assert.deepEqual(selfAdvanceMonths(day("2026-03-31")), ["2026-03", "2026-04"])
    for (const m of selfAdvanceMonths(day("2026-12-08"))) assert.ok(advanceMonths(day("2026-12-08")).includes(m))
    assert.equal(MAX_PENDING_SELF_ADVANCES, 3)
  })
})

describe("évolution des effectifs", () => {
  const today = day("2026-12-08")
  it("douze mois, du plus ancien au mois en cours, arrêté à aujourd'hui", () => {
    const p = headcountByMonth(today, [])
    assert.equal(p.length, 12)
    assert.deepEqual([p[0].year, p[0].month, p[11].year, p[11].month], [2026, 1, 2026, 12])
    assert.deepEqual(p.map((x) => x.count), Array(12).fill(0))
    assert.equal(headcountMonthName(p[11]), "décembre 2026")
  })
  it("entrée comptée dès son mois, sortie retirée dès le mois où elle a lieu", () => {
    const p = headcountByMonth(today, [
      { entry: day("2025-06-01"), exit: null },
      { entry: day("2026-03-15"), exit: null },
      { entry: day("2026-01-10"), exit: day("2026-09-01") },   // dernier jour travaillé : 31 août
      { entry: day("2026-12-20"), exit: null },               // pas encore entré aujourd'hui
    ])
    assert.deepEqual(p.map((x) => x.count), [2, 2, 3, 3, 3, 3, 3, 3, 2, 2, 2, 2])
  })
  it("nombre de mois borné", () => {
    assert.equal(headcountByMonth(today, [], 3).length, 3)
    assert.equal(headcountByMonth(today, [], 500).length, 36)
    assert.equal(headcountByMonth(today, [], 0).length, 12)
  })
  it("dates d'une fiche : embauche, sinon premier contrat, sinon création ; sortie seulement si la fiche est désactivée", () => {
    const base = { active: true, hiredAt: null, createdAt: new Date("2026-05-04T15:30:00Z"), updatedAt: new Date("2026-11-20T10:00:00Z"), contracts: [] as { startDate: Date; endDate: Date | null }[] }
    assert.deepEqual(headcountFact(base), { entry: day("2026-05-04"), exit: null })
    assert.deepEqual(headcountFact({ ...base, contracts: [{ startDate: day("2026-04-01"), endDate: null }, { startDate: day("2026-02-01"), endDate: day("2026-03-31") }] }).entry, day("2026-02-01"))
    assert.deepEqual(headcountFact({ ...base, hiredAt: day("2025-01-02"), contracts: [{ startDate: day("2026-02-01"), endDate: null }] }).entry, day("2025-01-02"))
    assert.deepEqual(headcountFact({ ...base, active: false }).exit, day("2026-11-20"))
    assert.deepEqual(headcountFact({ ...base, active: false, contracts: [{ startDate: day("2026-02-01"), endDate: day("2026-08-31") }] }).exit, day("2026-09-01"))
    // Un contrat encore ouvert sur une fiche désactivée : on retient la date de désactivation.
    assert.deepEqual(headcountFact({ ...base, active: false, contracts: [{ startDate: day("2026-02-01"), endDate: null }] }).exit, day("2026-11-20"))
    // Sortie jamais avant l'entrée.
    assert.deepEqual(headcountFact({ ...base, active: false, hiredAt: day("2026-12-01") }), { entry: day("2026-12-01"), exit: day("2026-12-01") })
  })
})
