/**
 * Heures RH, lot 40 — coupures d'un temps partiel (L3123-30) : une seule interruption par jour, de 2 h au plus,
 * signalée dans le planning de la semaine. Information seule. Tests purs et de câblage.
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import { legalAlerts, legalAlertsLabel, MAX_PART_TIME_INTERRUPTION_MINUTES, MAX_PART_TIME_INTERRUPTIONS, partTimeSplitAlerts, type TimedShift } from "@/lib/hr-hours/legal-limits.core"

const read = (p: string) => readFileSync(p, "utf8")
const M = 60_000
const base = Date.parse("2026-12-14T07:00:00Z")
const shift = (id: string, startMin: number, endMin: number, employeeId = "e1", day = "2026-12-14"): TimedShift => ({
  id, employeeId, day, startMs: base + startMin * M, endMs: base + endMin * M, workMinutes: endMin - startMin,
})
const PT = new Set(["e1"])

describe("coupures d'un temps partiel", () => {
  it("seuils : une coupure, 2 h", () => {
    assert.equal(MAX_PART_TIME_INTERRUPTIONS, 1)
    assert.equal(MAX_PART_TIME_INTERRUPTION_MINUTES, 120)
  })
  it("une coupure de 2 h pile : non ; 2 h 01 : les deux créneaux signalés", () => {
    assert.equal(partTimeSplitAlerts([shift("a", 0, 180), shift("b", 300, 420)], PT).size, 0)
    assert.deepEqual([...partTimeSplitAlerts([shift("a", 0, 180), shift("b", 301, 420)], PT)].sort(), ["a", "b"])
  })
  it("deux coupures courtes dans la journée : signalé", () => {
    assert.equal(partTimeSplitAlerts([shift("a", 0, 60), shift("b", 90, 150), shift("c", 180, 240)], PT).size, 3)
  })
  it("créneaux qui se touchent ou se chevauchent : pas de coupure ; ordre d'arrivée sans effet", () => {
    assert.equal(partTimeSplitAlerts([shift("b", 120, 240), shift("a", 0, 120), shift("c", 300, 360)], PT).size, 0)
  })
  it("salarié à temps plein ou jours différents : rien", () => {
    assert.equal(partTimeSplitAlerts([shift("a", 0, 60, "e2"), shift("b", 90, 150, "e2"), shift("c", 200, 240, "e2")], PT).size, 0)
    assert.equal(partTimeSplitAlerts([shift("a", 0, 60), shift("b", 600, 660, "e1", "2026-12-15")], PT).size, 0)
  })
})

describe("bandeau et câblage", () => {
  it("la règle est dite, au pluriel si besoin", () => {
    const split = partTimeSplitAlerts([shift("a", 0, 60), shift("b", 400, 460)], PT)
    assert.match(legalAlertsLabel(legalAlerts([]), undefined, undefined, split) ?? "", /2 créneaux d'un temps partiel avec plus d'une coupure ou une coupure de plus de 2 h/)
    assert.equal(legalAlertsLabel(legalAlerts([]), undefined, undefined, new Set()), null)
  })
  it("le planning ne regarde que les contrats de moins de 35 h", () => {
    const view = read("src/components/hr-hours/WeekPlanningView.tsx")
    assert.match(view, /w !== undefined && w < LEGAL_WEEK_MINUTES/)
    assert.match(view, /legalAlertsLabel\(legal, partTime, night, split(, mayDay)?\)/)
    assert.match(view, />Coupure non conforme</)
  })
})
