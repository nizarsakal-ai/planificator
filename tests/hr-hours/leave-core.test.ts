/**
 * Heures RH, lot 2 : logique pure des congés (jours fériés, décompte, période, acquisition, solde, saisies).
 * Données synthétiques uniquement, aucune base.
 */
import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { formatDay, parseDay } from "@/lib/hr-hours/hr-hours.core"
import {
  LEAVE_ERRORS, accruedX100, allowanceX100, computeBalance, countLeaveDays, coveredDays, defaultPolicy, easterSunday, fmtDays, daysFieldValue,
  isCountedDay, parseDaysX100, periodOf, planAdjustment, planPolicy, publicHolidays,
} from "@/lib/hr-hours/leave.core"

const day = (s: string) => parseDay(s) as Date
const range = (a: string, b: string) => ({ start: day(a), end: day(b) })
const cdi = (from: string, to: string | null = null) => ({ startDate: day(from), endDate: to ? day(to) : null })

describe("jours fériés", () => {
  it("Pâques 2026 et 2027 ; les 11 jours fériés de 2026", () => {
    assert.equal(formatDay(easterSunday(2026)), "2026-04-05")
    assert.equal(formatDay(easterSunday(2027)), "2027-03-28")
    assert.deepEqual([...publicHolidays(2026)].sort(), ["2026-01-01", "2026-04-06", "2026-05-01", "2026-05-08", "2026-05-14", "2026-05-25", "2026-07-14", "2026-08-15", "2026-11-01", "2026-11-11", "2026-12-25"])
  })
})

describe("décompte des jours d'une absence", () => {
  it("ouvrables : du lundi au samedi ; ouvrés : du lundi au vendredi ; dimanche jamais", () => {
    // semaine du lundi 7 au dimanche 13 septembre 2026
    assert.equal(countLeaveDays(range("2026-09-07", "2026-09-13"), "WORKING_DAYS_6"), 6)
    assert.equal(countLeaveDays(range("2026-09-07", "2026-09-13"), "WORKING_DAYS_5"), 5)
    assert.equal(isCountedDay(day("2026-09-13"), "WORKING_DAYS_6"), false)
    assert.equal(isCountedDay(day("2026-09-12"), "WORKING_DAYS_6"), true)
    assert.equal(isCountedDay(day("2026-09-12"), "WORKING_DAYS_5"), false)
  })
  it("jour férié non décompté ; fenêtre : seuls les jours de la période comptent", () => {
    // semaine du 9 au 15 novembre 2026 : mercredi 11 férié
    assert.equal(countLeaveDays(range("2026-11-09", "2026-11-15"), "WORKING_DAYS_6"), 5)
    assert.equal(countLeaveDays(range("2026-11-09", "2026-11-15"), "WORKING_DAYS_5"), 4)
    // absence à cheval sur deux périodes (fin mai / début juin 2027) : 31 mai est un lundi
    const a = range("2027-05-28", "2027-06-02")
    assert.equal(countLeaveDays(a, "WORKING_DAYS_5", periodOf(day("2027-05-30"), 6)), 2)
    assert.equal(countLeaveDays(a, "WORKING_DAYS_5", periodOf(day("2027-06-01"), 6)), 2)
    assert.equal(countLeaveDays(a, "WORKING_DAYS_5"), 4)
    assert.equal(countLeaveDays(range("2026-09-10", "2026-09-09"), "WORKING_DAYS_5"), 0)
  })
})

describe("période et acquisition", () => {
  it("période du 1er juin : bornes ; période civile", () => {
    const p = periodOf(day("2026-12-08"), 6)
    assert.deepEqual([formatDay(p.start), formatDay(p.end)], ["2026-06-01", "2027-05-31"])
    assert.deepEqual(Object.values(periodOf(day("2026-05-31"), 6)).map(formatDay), ["2025-06-01", "2026-05-31"])
    assert.deepEqual(Object.values(periodOf(day("2026-06-01"), 6)).map(formatDay), ["2026-06-01", "2027-05-31"])
    assert.deepEqual(Object.values(periodOf(day("2026-12-08"), 1)).map(formatDay), ["2026-01-01", "2026-12-31"])
  })
  it("jours couverts par les contrats", () => {
    assert.equal(coveredDays([cdi("2026-09-01")], range("2026-09-01", "2026-09-30")), 30)
    assert.equal(coveredDays([cdi("2026-09-16")], range("2026-09-01", "2026-09-30")), 15)
    assert.equal(coveredDays([cdi("2026-01-01", "2026-09-10"), cdi("2026-09-21")], range("2026-09-01", "2026-09-30")), 20)
    assert.equal(coveredDays([], range("2026-09-01", "2026-09-30")), 0)
  })
  it("2,5 jours par mois complet, au prorata sinon, plafonné ; rien sans contrat", () => {
    const vac = defaultPolicy("VACATION")
    const period = periodOf(day("2026-12-08"), 6)
    // contrat depuis le 1er juin : juin à novembre complets = 6 mois
    assert.equal(accruedX100(vac, [cdi("2026-06-01")], period, day("2026-11-30")), 1500)
    // demi-mois de septembre (16 au 30 = 15 jours sur 30)
    assert.equal(accruedX100(vac, [cdi("2026-09-16")], period, day("2026-09-30")), 125)
    // année pleine : 30 jours, plafonnés à 30 même avec un taux plus fort
    assert.equal(accruedX100(vac, [cdi("2025-01-01")], period, period.end), 3000)
    assert.equal(accruedX100({ ...vac, accrualPerMonthX100: 300 }, [cdi("2025-01-01")], period, period.end), 3000)
    assert.equal(accruedX100({ ...vac, accrualPerMonthX100: 300, annualCapX100: null }, [cdi("2025-01-01")], period, period.end), 3600)
    assert.equal(accruedX100(vac, [], period, period.end), 0)
    assert.equal(accruedX100(defaultPolicy("RTT"), [cdi("2025-01-01")], period, period.end), 0)
  })
  it("dotation de période au prorata de la présence", () => {
    const rtt = { annualAllowanceX100: 1000 }
    const year = periodOf(day("2026-12-08"), 1)
    assert.equal(allowanceX100(rtt, [cdi("2025-01-01")], year), 1000)
    assert.equal(allowanceX100(rtt, [cdi("2026-07-01")], year), 504) // 184 jours sur 365
    assert.equal(allowanceX100(rtt, [], year), 0)
  })
})

describe("solde", () => {
  const vac = defaultPolicy("VACATION")
  const contracts = [cdi("2025-06-01")]
  const today = day("2026-12-08")
  it("congés payés : acquis de la période précédente − pris ; en attente à part ; refusé ignoré", () => {
    const b = computeBalance({
      policy: vac, contracts, today, adjustments: [],
      absences: [
        { startDate: day("2026-08-03"), endDate: day("2026-08-15"), status: "APPROVED" }, // 2 semaines ouvrables, 15 août (samedi) férié : 11 jours
        { startDate: day("2026-12-21"), endDate: day("2026-12-24"), status: "PENDING" }, // 4 jours
        { startDate: day("2026-10-05"), endDate: day("2026-10-09"), status: "REJECTED" },
        { startDate: day("2026-04-06"), endDate: day("2026-04-10"), status: "APPROVED" }, // période précédente : hors décompte
      ],
    })
    assert.equal(b.carriedX100, 3000)
    assert.equal(b.takenX100, 1100)
    assert.equal(b.pendingX100, 400)
    assert.equal(b.availableX100, 1900)
    assert.equal(b.afterPendingX100, 1500)
    assert.equal(b.accruingX100, 1564) // juin à novembre = 15 j, plus 8 jours de décembre sur 31
    assert.equal(b.grantedX100, 0)
  })
  it("prise anticipée : les jours en cours d'acquisition s'ajoutent au disponible", () => {
    const base = { contracts: [cdi("2026-06-01")], today, adjustments: [], absences: [] }
    assert.equal(computeBalance({ ...base, policy: vac }).availableX100, 0)
    assert.equal(computeBalance({ ...base, policy: { ...vac, allowAnticipated: true } }).availableX100, 1564)
  })
  it("ajustements : seuls ceux de la période en cours comptent ; solde négatif possible", () => {
    const b = computeBalance({
      policy: vac, contracts: [], today, absences: [{ startDate: day("2026-12-01"), endDate: day("2026-12-02"), status: "APPROVED" }],
      adjustments: [{ daysX100: 500, effectiveDate: day("2026-06-01") }, { daysX100: -150, effectiveDate: day("2026-11-02") }, { daysX100: 900, effectiveDate: day("2026-05-31") }],
    })
    assert.equal(b.adjustmentsX100, 350)
    assert.equal(b.availableX100, 150)
    assert.equal(computeBalance({ policy: vac, contracts: [], today, adjustments: [], absences: [{ startDate: day("2026-12-01"), endDate: day("2026-12-02"), status: "APPROVED" }] }).availableX100, -200)
  })
  it("RTT : dotation de l'année civile, jours ouvrés", () => {
    const rtt = { ...defaultPolicy("RTT"), enabled: true, annualAllowanceX100: 1000 }
    const b = computeBalance({ policy: rtt, contracts: [cdi("2025-01-01")], today, adjustments: [], absences: [{ startDate: day("2026-09-11"), endDate: day("2026-09-14"), status: "APPROVED" }] })
    assert.deepEqual([b.grantedX100, b.takenX100, b.availableX100, b.carriedX100], [1000, 200, 800, 0])
  })
})

describe("saisies et affichage", () => {
  it("jours : entiers, décimales, signe seulement si permis", () => {
    assert.equal(parseDaysX100("2,5"), 250)
    assert.equal(parseDaysX100("30"), 3000)
    assert.equal(parseDaysX100("0.25"), 25)
    assert.equal(parseDaysX100("-1,5"), null)
    assert.equal(parseDaysX100("-1,5", true), -150)
    assert.equal(parseDaysX100("+2", true), 200)
    for (const bad of ["", "abc", "1,234", "1e2", "2 jours", "--1"]) assert.equal(parseDaysX100(bad, true), null, bad)
    assert.deepEqual([fmtDays(250), fmtDays(0), fmtDays(-100), fmtDays(1564), fmtDays(3000)], ["2,5 j", "0 j", "−1 j", "15,64 j", "30 j"])
    assert.deepEqual([daysFieldValue(250), daysFieldValue(-150)], ["2,5", "-1,5"])
  })
  it("règle : valeurs acceptées et refus", () => {
    const base = { kind: "VACATION", enabled: true, countingMethod: "WORKING_DAYS_6", accrualPerMonth: "2,5", annualAllowance: "", annualCap: "30", periodStartMonth: "6", allowAnticipated: false }
    assert.deepEqual(planPolicy(base), { ok: true, value: defaultPolicy("VACATION") })
    assert.deepEqual(planPolicy({ ...base, annualCap: "" }), { ok: true, value: { ...defaultPolicy("VACATION"), annualCapX100: null } })
    assert.deepEqual(planPolicy({ ...base, kind: "SICK" }), { ok: false, error: LEAVE_ERRORS.kind })
    assert.deepEqual(planPolicy({ ...base, countingMethod: "x" }), { ok: false, error: LEAVE_ERRORS.method })
    assert.deepEqual(planPolicy({ ...base, accrualPerMonth: "11" }), { ok: false, error: LEAVE_ERRORS.accrual })
    assert.deepEqual(planPolicy({ ...base, annualAllowance: "367" }), { ok: false, error: LEAVE_ERRORS.allowance })
    assert.deepEqual(planPolicy({ ...base, annualCap: "abc" }), { ok: false, error: LEAVE_ERRORS.cap })
    for (const m of ["0", "13", "", "6.5"]) assert.deepEqual(planPolicy({ ...base, periodStartMonth: m }), { ok: false, error: LEAVE_ERRORS.month }, m)
  })
  it("ajustement : jamais zéro, date réelle, motif obligatoire et borné", () => {
    const base = { kind: "VACATION", days: "-1,5", effectiveDate: "2026-12-08", reason: "  Correction  " }
    assert.deepEqual(planAdjustment(base), { ok: true, value: { kind: "VACATION", daysX100: -150, effectiveDate: day("2026-12-08"), reason: "Correction" } })
    assert.deepEqual(planAdjustment({ ...base, days: "0" }), { ok: false, error: LEAVE_ERRORS.days })
    assert.deepEqual(planAdjustment({ ...base, days: "367" }), { ok: false, error: LEAVE_ERRORS.days })
    assert.deepEqual(planAdjustment({ ...base, effectiveDate: "2026-02-30" }), { ok: false, error: LEAVE_ERRORS.date })
    assert.deepEqual(planAdjustment({ ...base, reason: " " }), { ok: false, error: LEAVE_ERRORS.reason })
    assert.deepEqual(planAdjustment({ ...base, reason: "x".repeat(301) }), { ok: false, error: LEAVE_ERRORS.reason })
    assert.deepEqual(planAdjustment({ ...base, kind: "UNPAID" }), { ok: false, error: LEAVE_ERRORS.kind })
  })
})
