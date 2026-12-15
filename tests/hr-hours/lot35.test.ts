/**
 * Heures RH, lot 35 — repos hebdomadaire de 35 h d'affilée et 6 jours de travail au plus, signalés dans le planning de
 * la semaine (suite du lot 34). Information seule. Tests purs et de câblage.
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import { legalAlerts, legalAlertsLabel, longestRestMinutes, type TimedShift, type WeekBounds } from "@/lib/hr-hours/legal-limits.core"

const read = (p: string) => readFileSync(p, "utf8")
const H = 3_600_000
const at = (day: string, hour: number) => Date.parse(`${day}T00:00:00Z`) + hour * H
const shift = (id: string, day: string, from: number, to: number, employeeId = "e1"): TimedShift => ({
  id, employeeId, day, startMs: at(day, from), endMs: at(day, to), workMinutes: (to - from) * 60,
})
// Semaine du lundi 14 au dimanche 20 décembre 2026, en UTC simple.
const DAYS = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20"]
const week: WeekBounds = { fromMs: at(DAYS[0], 0), toMs: at("2026-12-21", 0) }

describe("repos de 35 h d'affilée dans la semaine", () => {
  it("lundi à vendredi 9 h – 17 h : le week-end suffit", () => {
    const r = legalAlerts(DAYS.slice(0, 5).map((d, i) => shift(`s${i}`, d, 9, 17)), [], week)
    assert.equal(r.noWeeklyRest.size, 0)
  })
  it("lundi à samedi 8 h – 20 h : 28 h du samedi 20 h au lundi suivant 0 h, signalé", () => {
    const r = legalAlerts(DAYS.slice(0, 6).map((d, i) => shift(`s${i}`, d, 8, 20)), [], week)
    assert.deepEqual([...r.noWeeklyRest], ["e1"])
  })
  it("35 h pile : non signalé ; 34 h : signalé", () => {
    // Samedi fin à 13 h : 35 h jusqu'au lundi 0 h.
    const base = DAYS.slice(0, 5).map((d, i) => shift(`s${i}`, d, 0, 23))
    assert.equal(legalAlerts([...base, shift("sa", DAYS[5], 9, 13)], [], week).noWeeklyRest.size, 0)
    assert.equal(legalAlerts([...base, shift("sa", DAYS[5], 9, 14)], [], week).noWeeklyRest.size, 1)
  })
  it("le repos peut être en début de semaine", () => {
    // Rien avant mercredi 11 h : 59 h.
    const r = legalAlerts(DAYS.slice(2).map((d, i) => shift(`s${i}`, d, 11, 22)), [], week)
    assert.equal(r.noWeeklyRest.size, 0)
  })
  it("un créneau de la semaine d'avant qui déborde sur le lundi occupe ce temps", () => {
    const sundayNight: TimedShift = { id: "prev", employeeId: "e1", day: "2026-12-13", startMs: at("2026-12-13", 20), endMs: at("2026-12-14", 14), workMinutes: 18 * 60 }
    // Sans le débordement, lundi 0 h → mardi 8 h ferait 32 h ; avec lui, le repos commence lundi 14 h : 18 h.
    const list = [sundayNight, ...DAYS.slice(1).map((d, i) => shift(`s${i}`, d, 8, 20))]
    assert.equal(longestRestMinutes(list, week), 18 * 60)
    assert.equal(longestRestMinutes(list.slice(1), week), 32 * 60)
    assert.equal(longestRestMinutes([shift("a", DAYS[0], 8, 20)], week), (24 * 6 + 4) * 60)
  })
  it("sans les bornes de la semaine : rien n'est calculé ; seuls les salariés planifiés comptent", () => {
    assert.equal(legalAlerts(DAYS.map((d, i) => shift(`s${i}`, d, 0, 23))).noWeeklyRest.size, 0)
    assert.equal(legalAlerts([], [shift("prev", "2026-12-13", 8, 20)], week).noWeeklyRest.size, 0)
  })
  it("chaque salarié est compté à part", () => {
    const busy = DAYS.slice(0, 6).map((d, i) => shift(`b${i}`, d, 8, 20, "e2"))
    const r = legalAlerts([...busy, shift("x", DAYS[0], 9, 17)], [], week)
    assert.deepEqual([...r.noWeeklyRest], ["e2"])
  })
})

describe("7 jours travaillés", () => {
  it("6 jours : non ; 7 jours, même courts : signalé", () => {
    assert.equal(legalAlerts(DAYS.slice(0, 6).map((d, i) => shift(`s${i}`, d, 9, 10))).sevenDays.size, 0)
    assert.deepEqual([...legalAlerts(DAYS.map((d, i) => shift(`s${i}`, d, 9, 10))).sevenDays], ["e1"])
  })
  it("deux créneaux le même jour comptent pour un jour ; le créneau d'avant la semaine ne compte pas", () => {
    const six = DAYS.slice(0, 6).flatMap((d, i) => [shift(`m${i}`, d, 8, 10), shift(`a${i}`, d, 14, 16)])
    assert.equal(legalAlerts(six, [shift("prev", "2026-12-13", 8, 10)]).sevenDays.size, 0)
  })
})

describe("message du bandeau", () => {
  it("les deux règles sont dites, au pluriel si besoin", () => {
    const seven = [...DAYS.map((d, i) => shift(`a${i}`, d, 8, 18)), ...DAYS.map((d, i) => shift(`b${i}`, d, 8, 18, "e2"))]
    const label = legalAlertsLabel(legalAlerts(seven, [], week)) ?? ""
    assert.match(label, /2 salariés sans 35 h de repos d'affilée dans la semaine/)
    assert.match(label, /2 salariés planifiés les 7 jours/)
    const one = legalAlertsLabel(legalAlerts(DAYS.slice(0, 6).map((d, i) => shift(`s${i}`, d, 8, 20)), [], week)) ?? ""
    assert.match(one, /1 salarié sans 35 h de repos/)
    assert.doesNotMatch(one, /7 jours/)
  })
})

describe("câblage", () => {
  const v = read("src/components/hr-hours/WeekPlanningView.tsx")
  it("bornes de la semaine passées au calcul ; repères dans la colonne de la semaine", () => {
    assert.match(v, /\{ fromMs: v\.from\.getTime\(\), toMs: v\.to\.getTime\(\)(, restReachMinutes: MIN_WEEKLY_REST_MINUTES)? \}/)
    assert.match(v, /legal\.noWeeklyRest\.has\(e\.id\)/)
    assert.match(v, /Pas de repos de 35 h/)
    assert.match(v, /legal\.sevenDays\.has\(e\.id\)/)
    assert.match(v, /7 jours travaillés/)
  })
  it("la vue de la semaine renvoie sa fin", () => {
    assert.match(read("src/lib/hr-hours/hr-hours.service.ts"), /return \{ timeZone, from, to, employees, shifts: weekShifts,/)
  })
})
