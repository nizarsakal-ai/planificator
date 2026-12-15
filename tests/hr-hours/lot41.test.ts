/**
 * Heures RH, lot 41 — temps partiel de moins de 24 h (repère neutre) et créneaux du 1er mai (alerte) dans le planning
 * de la semaine. Information seule. Tests purs et de câblage.
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import { legalAlerts, legalAlertsLabel, mayDayShifts, MIN_PART_TIME_WEEKLY_MINUTES, type TimedShift, underMinimumPartTime } from "@/lib/hr-hours/legal-limits.core"

const read = (p: string) => readFileSync(p, "utf8")
const shift = (id: string, day: string): TimedShift => {
  const startMs = Date.parse(`${day}T07:00:00Z`)
  return { id, employeeId: "e1", day, startMs, endMs: startMs + 4 * 3_600_000, workMinutes: 240 }
}

describe("temps partiel de moins de 24 h", () => {
  it("seuil de 24 h", () => assert.equal(MIN_PART_TIME_WEEKLY_MINUTES, 1440))
  it("20 h oui ; 24 h pile, 35 h, sans contrat ou 0 : non", () => {
    assert.equal(underMinimumPartTime(1200), true)
    assert.equal(underMinimumPartTime(1440), false)
    assert.equal(underMinimumPartTime(2100), false)
    assert.equal(underMinimumPartTime(null), false)
    assert.equal(underMinimumPartTime(undefined), false)
    assert.equal(underMinimumPartTime(0), false)
  })
})

describe("1er mai", () => {
  it("seuls les créneaux qui commencent un 1er mai, quelle que soit l'année", () => {
    const found = mayDayShifts([shift("a", "2026-05-01"), shift("b", "2026-04-30"), shift("c", "2027-05-01"), shift("d", "2026-05-02")])
    assert.deepEqual([...found].sort(), ["a", "c"])
  })
  it("le bandeau le dit, au pluriel si besoin ; rien sinon", () => {
    const two = mayDayShifts([shift("a", "2026-05-01"), shift("b", "2026-05-01")])
    assert.match(legalAlertsLabel(legalAlerts([]), undefined, undefined, undefined, two) ?? "", /2 créneaux le 1er mai, jour chômé/)
    assert.equal(legalAlertsLabel(legalAlerts([]), undefined, undefined, undefined, new Set()), null)
  })
})

describe("câblage du planning", () => {
  it("badge du 1er mai sur le créneau, repère des 24 h sur la ligne, drapeau du confort", () => {
    const view = read("src/components/hr-hours/WeekPlanningView.tsx")
    assert.match(view, /legalAlertsLabel\(legal, partTime, night, split, mayDay\)/)
    assert.match(view, />1er mai travaillé</)
    assert.match(view, /comfort && underMinimumPartTime\(contract\?\.weeklyMinutes\)/)
    assert.match(view, /const mayDay = comfort \? mayDayShifts\(v\.shifts(, v\.timeZone)?\)/)
  })
})
