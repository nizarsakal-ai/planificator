/**
 * Heures RH, lot 60 — heures du dimanche, des jours fériés et du 1er mai comptées à l'heure près : un créneau ou un
 * aller-retour qui passe minuit est coupé à minuit local (avant ce lot, tout allait au jour où il commençait).
 * Tests purs et de câblage.
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import { buildHoursReport, isMayDay, isSunday, minutesByLocalDay, parseDay, workMinutesOnDays, type ShiftLike } from "@/lib/hr-hours/hr-hours.core"
import { computeHoursDetail } from "@/lib/payroll-prep/payroll-detail.core"
import { isRetainedHoliday } from "@/lib/hr-hours/leave.core"

const TZ = "Europe/Paris"
const day = (s: string) => parseDay(s) as Date
const read = (p: string) => readFileSync(p, "utf8")

describe("découpage à minuit local", () => {
  it("un créneau de nuit est coupé à minuit, heure de Paris", () => {
    // Samedi 12 décembre 2026, 22 h → dimanche 6 h (heure d'hiver, UTC+1).
    const parts = minutesByLocalDay(new Date("2026-12-12T21:00:00Z"), new Date("2026-12-13T05:00:00Z"), TZ)
    assert.deepEqual([...parts], [["2026-12-12", 120], ["2026-12-13", 360]])
  })
  it("un créneau dans la journée reste entier ; un intervalle vide ne donne rien", () => {
    assert.deepEqual([...minutesByLocalDay(new Date("2026-12-13T08:00:00Z"), new Date("2026-12-13T12:00:00Z"), TZ)], [["2026-12-13", 240]])
    assert.deepEqual([...minutesByLocalDay(new Date("2026-12-13T08:00:00Z"), new Date("2026-12-13T08:00:00Z"), TZ)], [])
  })
  it("changement d'heure : la nuit du 25 octobre 2026 compte une heure de plus le dimanche", () => {
    // Samedi 24 octobre 22 h (UTC+2) → dimanche 25 octobre 6 h (UTC+1) : 2 h le samedi, 7 h le dimanche.
    const parts = minutesByLocalDay(new Date("2026-10-24T20:00:00Z"), new Date("2026-10-25T05:00:00Z"), TZ)
    assert.deepEqual([...parts], [["2026-10-24", 120], ["2026-10-25", 420]])
  })
  it("la pause est répartie au prorata ; un créneau entièrement retenu garde toutes ses heures de travail", () => {
    const night = { startAt: new Date("2026-12-12T21:00:00Z"), endAt: new Date("2026-12-13T05:00:00Z"), breakMinutes: 60 }
    assert.equal(workMinutesOnDays(night, TZ, isSunday), 315) // 6 h sur 8, pause d'une heure : 7 h × 6/8
    assert.equal(workMinutesOnDays(night, TZ, () => true), 420)
    assert.equal(workMinutesOnDays(night, TZ, () => false), 0)
  })
  it("jours reconnus : dimanche et 1er mai", () => {
    assert.deepEqual(["2026-12-13", "2026-12-12", "2026-05-01", "2027-05-01", "2026-05-02"].map((d) => [isSunday(d), isMayDay(d)]), [[true, false], [false, false], [false, true], [false, true], [false, false]])
  })
})

describe("rapport d'heures", () => {
  const shift = (id: string, start: string, end: string, breakMinutes = 0): ShiftLike => ({ id, employeeId: "e1", startAt: new Date(start), endAt: new Date(end), breakMinutes })
  const base = (shifts: ShiftLike[], from = "2026-12-01", to = "2026-12-31") => buildHoursReport({
    employees: [{ id: "e1", firstName: "Ana", lastName: "Martin", jobTitle: null }],
    contracts: [{ id: "c", employeeId: "e1", type: "CDI" as const, startDate: day("2026-01-01"), endDate: null, weeklyMinutes: 2100, hourlyRateCents: null, monthlyBaseCents: null }],
    shifts, timeclocks: [], from: day(from), to: day(to), timeZone: TZ,
    isHoliday: (d) => isRetainedHoliday(day(d)),
  })[0]
  it("veille de Noël 20 h → 4 h : 4 h fériées ; le total ne change pas", () => {
    const r = base([shift("a", "2026-12-24T19:00:00Z", "2026-12-25T03:00:00Z")])
    assert.deepEqual([r.plannedMinutes, r.holidayMinutes], [480, 240])
  })
  it("samedi 22 h → dimanche 6 h avec une heure de pause : 5 h 15 de dimanche", () => {
    assert.equal(base([shift("a", "2026-12-12T21:00:00Z", "2026-12-13T05:00:00Z", 60)]).sundayMinutes, 315)
  })
  it("30 avril 22 h → 1er mai 6 h : 6 h du 1er mai, avec avril (le créneau reste au jour où il commence)", () => {
    const s = [shift("a", "2026-04-30T20:00:00Z", "2026-05-01T04:00:00Z")]
    assert.equal(base(s, "2026-04-01", "2026-04-30").mayDayMinutes, 360)
    assert.equal(base(s, "2026-05-01", "2026-05-31").mayDayMinutes, 0)
  })
})

describe("pré-paie", () => {
  const seg = (dayOf: string, start: string, end: string) => ({ employeeId: "e1", day: dayOf, startAt: new Date(start), endAt: new Date(end) })
  const weekly = [{ employeeId: "e1", startDate: day("2026-01-01"), endDate: null, weeklyMinutes: 35 * 60 }]
  it("aller-retour du samedi soir au dimanche matin : la part du dimanche seulement", () => {
    const d = computeHoursDetail(2026, 12, [seg("2026-12-12", "2026-12-12T21:00:00Z", "2026-12-13T05:00:00Z")], weekly, TZ).get("e1")
    assert.equal(d?.sundayMinutes, 360)
  })
  it("nuit du 14 juillet commencée la veille : fériée après minuit", () => {
    const d = computeHoursDetail(2026, 7, [seg("2026-07-13", "2026-07-13T19:00:00Z", "2026-07-14T03:00:00Z")], weekly, TZ).get("e1")
    assert.equal(d?.holidayMinutes, 300)
  })
})

describe("câblage et textes", () => {
  it("rapport et pré-paie passent par le même découpage", () => {
    assert.match(read("src/lib/hr-hours/hr-hours.core.ts"), /sundayMinutes \+= workMinutesOnDays\(s, timeZone, isSunday\)/)
    assert.match(read("src/lib/payroll-prep/payroll-detail.core.ts"), /a\.sunday \+= workMinutesOnDays\(segment, timeZone, isSunday\)/)
    assert.match(read("src/lib/payroll-prep/payroll-detail.core.ts"), /a\.mayDay \+= workMinutesOnDays\(segment, timeZone, isMayDay\)/)
  })
  it("l'écran et le classeur disent la règle « à l'heure près »", () => {
    assert.match(read("src/components/hr-hours/HoursReportView.tsx"), /Heures du dimanche : heures qui tombent un dimanche \(à l'heure près/)
    assert.match(read("src/lib/hr-hours/hours-report-xlsx.ts"), /Heures de jour férié : heures qui tombent un de ces jours \(à l'heure près/)
  })
})
