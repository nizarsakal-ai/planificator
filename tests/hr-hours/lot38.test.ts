/**
 * Heures RH, lot 38 — pause de 20 min dès 6 h de travail d'affilée (L3121-16), signalée dans le planning de la
 * semaine. Information seule. Tests purs et de câblage.
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import { BREAK_AFTER_MINUTES, legalAlerts, legalAlertsLabel, MIN_BREAK_MINUTES, type TimedShift } from "@/lib/hr-hours/legal-limits.core"

const read = (p: string) => readFileSync(p, "utf8")
const M = 60_000
const base = Date.parse("2026-12-14T08:00:00Z")
/** Créneau qui commence `startMin` minutes après lundi 8 h UTC, de `spanMin` minutes, avec `pause` minutes de pause. */
const shift = (id: string, startMin: number, spanMin: number, pause = 0, employeeId = "e1"): TimedShift => ({
  id, employeeId, day: "2026-12-14", startMs: base + startMin * M, endMs: base + (startMin + spanMin) * M, workMinutes: spanMin - pause, breakMinutes: pause,
})

describe("pause de 20 min dès 6 h", () => {
  it("seuils : 6 h et 20 min", () => {
    assert.equal(BREAK_AFTER_MINUTES, 360)
    assert.equal(MIN_BREAK_MINUTES, 20)
  })
  it("5 h 59 sans pause : non ; 6 h sans pause : signalé", () => {
    assert.equal(legalAlerts([shift("a", 0, 359)]).noBreak.size, 0)
    assert.deepEqual([...legalAlerts([shift("a", 0, 360)]).noBreak], ["a"])
  })
  it("une pause saisie de 20 min suffit ; 19 min non", () => {
    assert.equal(legalAlerts([shift("a", 0, 500, 20)]).noBreak.size, 0)
    assert.deepEqual([...legalAlerts([shift("a", 0, 500, 19)]).noBreak], ["a"])
  })
  it("journée coupée : 20 min d'écart entre deux créneaux comptent comme pause, 19 min non", () => {
    assert.equal(legalAlerts([shift("a", 0, 240), shift("b", 260, 240)]).noBreak.size, 0)
    assert.deepEqual([...legalAlerts([shift("a", 0, 240), shift("b", 259, 240)]).noBreak].sort(), ["a", "b"])
  })
  it("chaque salarié est regardé à part ; les créneaux de la semaine d'avant ne sont pas signalés", () => {
    const before = { ...shift("x", -400, 380), day: "2026-12-13" }
    const r = legalAlerts([shift("a", 0, 200), shift("b", 0, 400, 0, "e2")], [before])
    assert.deepEqual([...r.noBreak], ["b"])
  })
  it("bandeau : la règle est dite, au pluriel si besoin", () => {
    assert.match(legalAlertsLabel(legalAlerts([shift("a", 0, 400), shift("b", 0, 400, 0, "e2")])) ?? "", /2 créneaux de 6 h ou plus sans pause de 20 min/)
    assert.match(legalAlertsLabel(legalAlerts([shift("a", 0, 400)])) ?? "", /1 créneau de 6 h ou plus sans pause de 20 min/)
  })
})

describe("câblage", () => {
  it("le planning affiche le repère sur le créneau", () => {
    const view = read("src/components/hr-hours/WeekPlanningView.tsx")
    assert.match(view, /legal\.noBreak\.has\(s\.id\)/)
    assert.match(view, />Sans pause de 20 min</)
  })
})
