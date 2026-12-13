/**
 * Heures RH, lot 1 : logique pure (saisies, fuseaux, chevauchements, heures de nuit, rapport d'heures).
 * Données synthétiques uniquement, aucune base.
 */
import assert from "node:assert/strict"
import { describe, it } from "node:test"
import {
  HR_HOURS_ERRORS, buildHoursReport, contractAt, contractsOverlap, fmtMinutes, fmtWeekly, localParts, localToUtc, mondayOf, monthPeriod,
  nightMinutes, parseDay, parseEuros, parseHours, parseTime, planContract, planShift, safeTimeZone, shiftWorkMinutes, shiftsOverlap, weeksOf,
  type ContractLike, type ShiftLike,
} from "@/lib/hr-hours/hr-hours.core"
import { isHrHoursEnabled } from "@/lib/hr-hours/hr-hours-feature-flag"
import { resolveStockAccessCore } from "@/lib/stock/access"

const PARIS = "Europe/Paris"
const day = (s: string) => parseDay(s) as Date
const shift = (id: string, employeeId: string, d: string, start: string, end: string, pause = 0): ShiftLike => {
  const p = planShift({ day: d, start, end, breakMinutes: String(pause), position: "", note: "" }, PARIS)
  assert.ok(p.ok, `${d} ${start}-${end}`)
  return { id, employeeId, startAt: p.value.startAt, endAt: p.value.endAt, breakMinutes: p.value.breakMinutes }
}
const contract = (over: Partial<ContractLike> = {}): ContractLike => ({ id: "c1", employeeId: "e1", type: "CDI", startDate: day("2026-01-01"), endDate: null, weeklyMinutes: 2100, hourlyRateCents: 1500, monthlyBaseCents: null, ...over })

describe("drapeau et garde", () => {
  it("seule la valeur exacte \"true\" active le module", () => {
    assert.equal(isHrHoursEnabled({ HR_HOURS_ENABLED: "true" }), true)
    for (const v of [undefined, "", "TRUE", "1", "oui", " true"]) assert.equal(isHrHoursEnabled({ HR_HOURS_ENABLED: v }), false, String(v))
  })
  it("réservé aux administrateurs ayant une société", () => {
    assert.equal(resolveStockAccessCore(true, { user: { id: "u", role: "ADMIN", companyId: "c" } }).ok, true)
    for (const role of ["EMPLOYEE", "TEAM_LEADER", "CLIENT"]) assert.equal(resolveStockAccessCore(true, { user: { id: "u", role, companyId: "c" } }).ok, false, role)
    assert.equal(resolveStockAccessCore(true, { user: { id: "u", role: "ADMIN", companyId: "" } }).ok, false)
  })
})

describe("saisies", () => {
  it("jours, heures, durées et montants", () => {
    assert.equal(parseDay("2026-02-30"), null)
    assert.equal(parseDay("2026-12-08")?.toISOString(), "2026-12-08T00:00:00.000Z")
    assert.equal(parseTime("07:30"), 450)
    for (const v of ["24:00", "7:30", "07:60", ""]) assert.equal(parseTime(v), null, v)
    assert.equal(parseHours("35"), 2100)
    assert.equal(parseHours("17,5"), 1050)
    assert.equal(parseHours("35h30"), 2130)
    assert.equal(parseHours("35:30"), 2130)
    for (const v of ["", "abc", "35,33", "-5"]) assert.equal(parseHours(v), null, v)
    assert.equal(parseEuros("12"), 1200)
    assert.equal(parseEuros("12,5"), 1250)
    assert.equal(parseEuros("12.55 €"), 1255)
    for (const v of ["", "-1", "1,234", "x"]) assert.equal(parseEuros(v), null, v)
  })
  it("contrat : champs obligatoires, bornes, fin exigée pour un CDD", () => {
    const base = { type: "CDI", startDate: "2026-09-01", endDate: "", weeklyHours: "35", hourlyRate: "12,50", monthlyBase: "" }
    const ok = planContract(base)
    assert.ok(ok.ok)
    assert.deepEqual({ w: ok.value.weeklyMinutes, h: ok.value.hourlyRateCents, m: ok.value.monthlyBaseCents, e: ok.value.endDate }, { w: 2100, h: 1250, m: null, e: null })
    const err = (over: Partial<typeof base>) => { const r = planContract({ ...base, ...over }); return r.ok ? null : r.error }
    assert.equal(err({ type: "STAGE" }), HR_HOURS_ERRORS.type)
    assert.equal(err({ startDate: "01/09/2026" }), HR_HOURS_ERRORS.startDate)
    assert.equal(err({ endDate: "2026-08-31" }), HR_HOURS_ERRORS.endDate)
    assert.equal(err({ type: "CDD" }), HR_HOURS_ERRORS.cddEnd)
    assert.equal(err({ type: "CDD", endDate: "2026-12-31" }), null)
    assert.equal(err({ weeklyHours: "0" }), HR_HOURS_ERRORS.weekly)
    assert.equal(err({ weeklyHours: "61" }), HR_HOURS_ERRORS.weekly)
    assert.equal(err({ hourlyRate: "1001" }), HR_HOURS_ERRORS.hourly)
    assert.equal(err({ monthlyBase: "abc" }), HR_HOURS_ERRORS.monthly)
  })
  it("créneau : heure locale convertie en UTC, été comme hiver", () => {
    const hiver = planShift({ day: "2026-12-08", start: "07:00", end: "12:30", breakMinutes: "", position: "Accueil", note: "" }, PARIS)
    assert.ok(hiver.ok)
    assert.equal(hiver.value.startAt.toISOString(), "2026-12-08T06:00:00.000Z")
    assert.equal(hiver.value.endAt.toISOString(), "2026-12-08T11:30:00.000Z")
    const ete = planShift({ day: "2026-07-08", start: "07:00", end: "12:30", breakMinutes: "30", position: "", note: "" }, PARIS)
    assert.ok(ete.ok)
    assert.equal(ete.value.startAt.toISOString(), "2026-07-08T05:00:00.000Z")
    assert.equal(shiftWorkMinutes(ete.value), 300)
    assert.deepEqual(localParts(ete.value.startAt, PARIS), { day: "2026-07-08", minute: 420 })
  })
  it("créneau : une fin avant le début tombe le lendemain ; refus des saisies incohérentes", () => {
    const nuit = planShift({ day: "2026-12-08", start: "22:00", end: "06:00", breakMinutes: "", position: "", note: "" }, PARIS)
    assert.ok(nuit.ok)
    assert.equal(nuit.value.endAt.toISOString(), "2026-12-09T05:00:00.000Z")
    const err = (o: Record<string, string>) => { const r = planShift({ day: "2026-12-08", start: "08:00", end: "12:00", breakMinutes: "", position: "", note: "", ...o }, PARIS); return r.ok ? null : r.error }
    assert.equal(err({ day: "2026-13-01" }), HR_HOURS_ERRORS.day)
    assert.equal(err({ start: "8h" }), HR_HOURS_ERRORS.time)
    assert.equal(err({ end: "08:00" }), HR_HOURS_ERRORS.sameTime)
    assert.equal(err({ start: "08:00", end: "07:00" }), HR_HOURS_ERRORS.tooLong)
    assert.equal(err({ breakMinutes: "240" }), HR_HOURS_ERRORS.breakTime)
    assert.equal(err({ breakMinutes: "x" }), HR_HOURS_ERRORS.breakTime)
    assert.equal(err({ position: "p".repeat(81) }), HR_HOURS_ERRORS.position)
    assert.equal(err({ note: "n".repeat(301) }), HR_HOURS_ERRORS.note)
  })
  it("changement d'heure : l'aller-retour local ↔ UTC reste exact la veille et le lendemain", () => {
    for (const d of ["2026-03-28", "2026-03-30", "2026-10-24", "2026-10-26"]) {
      const at = localToUtc(day(d), 9 * 60, PARIS)
      assert.deepEqual(localParts(at, PARIS), { day: d, minute: 540 }, d)
    }
    assert.equal(safeTimeZone("Mars/Olympus"), "Europe/Paris")
    assert.equal(safeTimeZone("Africa/Casablanca"), "Africa/Casablanca")
  })
})

describe("chevauchements", () => {
  it("créneaux : bord à bord autorisé, recouvrement refusé", () => {
    const a = shift("a", "e1", "2026-12-08", "07:00", "12:00")
    assert.equal(shiftsOverlap(a, shift("b", "e1", "2026-12-08", "12:00", "17:00")), false)
    assert.equal(shiftsOverlap(a, shift("c", "e1", "2026-12-08", "11:59", "17:00")), true)
    assert.equal(shiftsOverlap(shift("n", "e1", "2026-12-07", "22:00", "07:30"), a), true)
  })
  it("contrats : jours inclus, fin vide = sans fin", () => {
    const cdd = { startDate: day("2026-01-01"), endDate: day("2026-06-30") }
    assert.equal(contractsOverlap(cdd, { startDate: day("2026-07-01"), endDate: null }), false)
    assert.equal(contractsOverlap(cdd, { startDate: day("2026-06-30"), endDate: null }), true)
    assert.equal(contractsOverlap({ startDate: day("2026-01-01"), endDate: null }, { startDate: day("2030-01-01"), endDate: null }), true)
    const list = [contract({ id: "a", endDate: day("2026-06-30") }), contract({ id: "b", startDate: day("2026-07-01"), weeklyMinutes: 1200 })]
    assert.equal(contractAt(list, day("2026-06-30"))?.id, "a")
    assert.equal(contractAt(list, day("2026-07-01"))?.id, "b")
    assert.equal(contractAt(list, day("2025-12-31")), null)
  })
})

describe("heures de nuit (21 h – 6 h)", () => {
  it("jour, soirée, nuit complète, petit matin", () => {
    assert.equal(nightMinutes(shift("a", "e", "2026-12-08", "08:00", "17:00"), PARIS), 0)
    assert.equal(nightMinutes(shift("b", "e", "2026-12-08", "18:00", "23:00"), PARIS), 120)
    assert.equal(nightMinutes(shift("c", "e", "2026-12-08", "22:00", "06:00"), PARIS), 480)
    assert.equal(nightMinutes(shift("d", "e", "2026-12-08", "04:00", "09:00"), PARIS), 120)
    assert.equal(nightMinutes(shift("f", "e", "2026-12-08", "20:00", "07:00"), PARIS), 540)
  })
})

describe("rapport d'heures", () => {
  const employees = [{ id: "e1", firstName: "Claire", lastName: "Martin", jobTitle: "Accueil" }, { id: "e2", firstName: "Sam", lastName: "Durand", jobTitle: null }]
  it("semaines et période d'un mois", () => {
    assert.deepEqual(monthPeriod("2026-09"), { from: day("2026-09-01"), to: day("2026-09-30") })
    assert.equal(monthPeriod("2026-13"), null)
    assert.equal(mondayOf(day("2026-09-06")).toISOString().slice(0, 10), "2026-08-31")
    assert.deepEqual(weeksOf(day("2026-09-01"), day("2026-09-30")).map((d) => d.toISOString().slice(0, 10)), ["2026-08-31", "2026-09-07", "2026-09-14", "2026-09-21", "2026-09-28"])
  })
  it("prévu, nuit, heures supplémentaires par semaine entière terminée dans la période, pointé", () => {
    const shifts = [
      // Semaine du 7 septembre : 5 × 8 h = 40 h → 5 h supplémentaires pour un contrat de 35 h.
      ...["07", "08", "09", "10", "11"].map((d, i) => shift(`w${i}`, "e1", `2026-09-${d}`, "08:00", "17:00", 60)),
      // Semaine à cheval (lundi 31 août hors période) : 2 × 20 h dont 20 h en août → 40 h sur la semaine entière.
      shift("a1", "e1", "2026-08-31", "00:00", "16:00"), shift("a2", "e1", "2026-09-01", "06:00", "22:00"), shift("a3", "e1", "2026-09-02", "08:00", "16:00"),
      // Semaine du 28 septembre : se termine en octobre, donc pas d'heures supplémentaires comptées en septembre.
      shift("z1", "e1", "2026-09-28", "06:00", "22:00"), shift("z2", "e1", "2026-09-29", "06:00", "22:00"), shift("z3", "e1", "2026-09-30", "06:00", "22:00"),
      shift("n1", "e2", "2026-09-15", "22:00", "06:00"),
    ]
    const timeclocks = [
      { employeeId: "e1", checkInAt: new Date("2026-09-07T06:00:00Z"), checkOutAt: new Date("2026-09-07T15:10:00Z") },
      { employeeId: "e1", checkInAt: new Date("2026-09-08T06:00:00Z"), checkOutAt: null },
      { employeeId: "e1", checkInAt: new Date("2026-09-09T06:00:00Z"), checkOutAt: new Date("2026-09-10T06:00:00Z") },
    ]
    const [r1, r2] = buildHoursReport({ employees, contracts: [contract()], shifts, timeclocks, from: day("2026-09-01"), to: day("2026-09-30"), timeZone: PARIS })
    assert.equal(r1.contract?.id, "c1")
    assert.deepEqual(r1.weeks, [
      { monday: "2026-08-31", plannedMinutes: 16 * 60 + 8 * 60 }, { monday: "2026-09-07", plannedMinutes: 40 * 60 },
      { monday: "2026-09-14", plannedMinutes: 0 }, { monday: "2026-09-21", plannedMinutes: 0 }, { monday: "2026-09-28", plannedMinutes: 48 * 60 },
    ])
    assert.equal(r1.plannedMinutes, (24 + 40 + 48) * 60)
    assert.equal(r1.plannedDays, 10)
    assert.equal(r1.overtimeMinutes, (40 - 35) * 60 + (40 - 35) * 60)
    assert.equal(r1.normalMinutes, r1.plannedMinutes - r1.overtimeMinutes)
    assert.equal(r1.nightMinutes, 4 * 60) // 21 h – 22 h les 1er, 28, 29 et 30 ; le 31 août est hors période
    assert.equal(r1.workedMinutes, 550)
    assert.equal(r1.gapMinutes, 550 - r1.plannedMinutes)
    assert.equal(r2.contract, null)
    assert.equal(r2.plannedMinutes, 480)
    assert.equal(r2.nightMinutes, 480)
    assert.equal(r2.overtimeMinutes, 0)
    assert.equal(r2.gapMinutes, null)
  })
  it("affichage", () => {
    assert.equal(fmtMinutes(125), "2h05")
    assert.equal(fmtMinutes(0), "–")
    assert.equal(fmtMinutes(-30), "−0h30")
    assert.equal(fmtWeekly(2100), "35 h")
    assert.equal(fmtWeekly(1050), "17 h 30")
  })
})
