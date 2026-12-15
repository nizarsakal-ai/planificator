/**
 * Heures RH, lot 61 — repère « 1er mai travaillé » (planning de la semaine) et « 1er mai chômé » (message
 * d'enregistrement) : aussi pour un créneau commencé le 30 avril qui passe minuit, comme le rapport d'heures (lot 60).
 * Tests purs et de câblage.
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import { legalAlerts, mayDayShifts, shiftLegalWarning, type TimedShift } from "@/lib/hr-hours/legal-limits.core"

const TZ = "Europe/Paris"
const read = (p: string) => readFileSync(p, "utf8")
// Heure d'été à Paris (UTC+2) : `start`/`end` en UTC.
const shift = (id: string, day: string, start: string, end: string): TimedShift => {
  const startMs = Date.parse(start), endMs = Date.parse(end)
  return { id, employeeId: "e1", day, startMs, endMs, workMinutes: (endMs - startMs) / 60_000, breakMinutes: 0 }
}
const eve = shift("eve", "2026-04-30", "2026-04-30T20:00:00Z", "2026-05-01T02:00:00Z") // 30 avril 22 h → 1er mai 4 h
const day = shift("day", "2026-05-01", "2026-05-01T06:00:00Z", "2026-05-01T12:00:00Z") // 1er mai 8 h → 14 h
const late = shift("late", "2026-04-30", "2026-04-30T14:00:00Z", "2026-04-30T22:00:00Z") // 30 avril 16 h → minuit pile
const after = shift("after", "2026-05-01", "2026-05-01T20:00:00Z", "2026-05-02T02:00:00Z") // 1er mai 22 h → 2 mai 4 h

describe("créneaux du 1er mai", () => {
  it("avec le fuseau : le créneau commencé la veille qui passe minuit compte", () => {
    assert.deepEqual([...mayDayShifts([eve, day, late, after], TZ)].sort(), ["after", "day", "eve"])
  })
  it("un créneau qui finit à minuit pile n'empiète pas sur le 1er mai", () => {
    assert.deepEqual([...mayDayShifts([late], TZ)], [])
  })
  it("sans fuseau : règle d'avant (jour où commence le créneau)", () => {
    assert.deepEqual([...mayDayShifts([eve, day, late, after])].sort(), ["after", "day"])
  })
  it("message d'enregistrement : « 1er mai chômé » pour la nuit du 30 avril", () => {
    const week = [eve]
    const bounds = { fromMs: Date.parse("2026-04-26T22:00:00Z"), toMs: Date.parse("2026-05-03T22:00:00Z") }
    assert.match(shiftLegalWarning(legalAlerts(week, [], bounds), week, "eve", [], { mayDay: mayDayShifts(week, TZ) }) ?? "", /1er mai chômé/)
  })
})

describe("câblage", () => {
  it("planning de la semaine et message d'enregistrement passent le fuseau de la société", () => {
    assert.match(read("src/components/hr-hours/WeekPlanningView.tsx"), /const mayDay = comfort \? mayDayShifts\(v\.shifts, v\.timeZone\)/)
    assert.match(read("src/lib/hr-hours/legal-limits.service.ts"), /mayDay: mayDayShifts\(week, timeZone\)/)
  })
})
