/**
 * Heures RH, lot 39 — travail de nuit dans le planning de la semaine : travailleur de nuit (3 h de nuit au moins
 * 2 jours, L3122-5) et journées de plus de 8 h pour lui (L3122-6). Information seule. Tests purs et de câblage.
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import { legalAlerts, legalAlertsLabel, MAX_NIGHT_WORKER_DAILY_MINUTES, nightAlerts, NIGHT_WORKER_MIN_DAYS, NIGHT_WORKER_MIN_NIGHT_MINUTES, type TimedShift } from "@/lib/hr-hours/legal-limits.core"
import { nightMinutes } from "@/lib/hr-hours/hr-hours.core"

const read = (p: string) => readFileSync(p, "utf8")
const shift = (id: string, day: string, workMinutes: number, employeeId = "e1"): TimedShift => ({ id, employeeId, day, startMs: 0, endMs: 0, workMinutes })
const nights = (entries: [string, number][]) => new Map(entries)

describe("travailleur de nuit", () => {
  it("seuils : 3 h de nuit, 2 jours, 8 h par jour", () => {
    assert.equal(NIGHT_WORKER_MIN_NIGHT_MINUTES, 180)
    assert.equal(NIGHT_WORKER_MIN_DAYS, 2)
    assert.equal(MAX_NIGHT_WORKER_DAILY_MINUTES, 480)
  })
  it("3 h de nuit deux jours : travailleur de nuit ; un seul jour, ou 2 h 59 : non", () => {
    const week = [shift("a", "2026-12-14", 420), shift("b", "2026-12-15", 420)]
    assert.deepEqual([...nightAlerts(week, nights([["a", 180], ["b", 180]])).nightWorkers], ["e1"])
    assert.equal(nightAlerts(week, nights([["a", 180], ["b", 179]])).nightWorkers.size, 0)
    assert.equal(nightAlerts(week, nights([["a", 600]])).nightWorkers.size, 0)
  })
  it("les heures de nuit de deux créneaux du même jour s'additionnent", () => {
    const week = [shift("a", "2026-12-14", 120), shift("a2", "2026-12-14", 120), shift("b", "2026-12-15", 240)]
    assert.equal(nightAlerts(week, nights([["a", 90], ["a2", 90], ["b", 200]])).nightWorkers.size, 1)
  })
})

describe("8 h par jour pour un travailleur de nuit", () => {
  it("8 h pile : non ; 8 h 01 : tous les créneaux du jour signalés", () => {
    const n = nights([["a", 200], ["b", 200], ["c", 0]])
    assert.equal(nightAlerts([shift("a", "2026-12-14", 480), shift("b", "2026-12-15", 480)], n).longNightDay.size, 0)
    const r = nightAlerts([shift("a", "2026-12-14", 400), shift("c", "2026-12-14", 81), shift("b", "2026-12-15", 480)], n)
    assert.deepEqual([...r.longNightDay].sort(), ["a", "c"])
  })
  it("un salarié de jour peut faire plus de 8 h (seule la limite de 10 h du lot 34 joue)", () => {
    assert.equal(nightAlerts([shift("a", "2026-12-14", 590)], nights([])).longNightDay.size, 0)
  })
})

describe("plage de nuit", () => {
  it("21 h – 6 h : un créneau de 22 h à 6 h a 8 h de nuit ; minuit – 6 h : 6 h", () => {
    const s = { startAt: new Date("2026-12-14T21:00:00Z"), endAt: new Date("2026-12-15T05:00:00Z") } // 22 h – 6 h à Paris
    assert.equal(nightMinutes(s, "Europe/Paris"), 480)
    assert.equal(nightMinutes(s, "Europe/Paris", { startMinute: 0, endMinute: 360 }), 360)
  })
})

describe("bandeau et câblage", () => {
  it("la règle est dite, au pluriel si besoin", () => {
    const n = nightAlerts([shift("a", "2026-12-14", 540), shift("b", "2026-12-15", 540)], nights([["a", 200], ["b", 200]]))
    assert.match(legalAlertsLabel(legalAlerts([]), undefined, n) ?? "", /2 créneaux sur une journée de plus de 8 h pour un travailleur de nuit/)
    assert.equal(legalAlertsLabel(legalAlerts([]), undefined, nightAlerts([], new Map())), null)
  })
  it("le planning calcule les heures de nuit avec la plage de la société", () => {
    const view = read("src/components/hr-hours/WeekPlanningView.tsx")
    assert.match(view, /nightMinutes\(\{ startAt: new Date\(s\.startMs\), endAt: new Date\(s\.endMs\) \}, v\.timeZone, nightWindow\(rules\)\)/)
    assert.match(view, /legalAlertsLabel\(legal, partTime, night(, split)?(, mayDay)?\)/)
    assert.match(view, />Plus de 8 h \(travail de nuit\)</)
    assert.match(view, />Travailleur de nuit</)
  })
})
