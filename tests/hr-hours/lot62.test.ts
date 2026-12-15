/**
 * Heures RH, lot 62 — travailleur de nuit reconnu aussi par 270 h de nuit sur les 12 mois qui finissent avec la semaine
 * affichée (L3122-23). Tests purs et de câblage.
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import { legalAlerts, nightAlerts, nightYearStart, NIGHT_WORKER_YEAR_MINUTES, shiftLegalWarning, type TimedShift } from "@/lib/hr-hours/legal-limits.core"
import { parseDay } from "@/lib/hr-hours/hr-hours.core"

const read = (p: string) => readFileSync(p, "utf8")
const shift = (id: string, day: string, workMinutes: number): TimedShift => ({ id, employeeId: "e1", day, startMs: Date.parse(`${day}T08:00:00Z`), endMs: Date.parse(`${day}T08:00:00Z`) + workMinutes * 60_000, workMinutes, breakMinutes: 0 })
const nights = (pairs: [string, number][]) => new Map(pairs)

describe("travailleur de nuit sur 12 mois", () => {
  it("270 h de nuit sur 12 mois suffisent, même sans nuit cette semaine", () => {
    assert.equal(NIGHT_WORKER_YEAR_MINUTES, 270 * 60)
    const r = nightAlerts([shift("a", "2026-12-14", 420)], nights([]), new Map([["e1", 270 * 60]]))
    assert.deepEqual([...r.nightWorkers], ["e1"])
    assert.deepEqual([...(r.byYear ?? [])], ["e1"])
  })
  it("269 h 59 ne suffisent pas", () => {
    assert.equal(nightAlerts([shift("a", "2026-12-14", 420)], nights([]), new Map([["e1", 270 * 60 - 1]])).nightWorkers.size, 0)
  })
  it("reconnu par la semaine : pas compté « sur 12 mois »", () => {
    const r = nightAlerts([shift("a", "2026-12-14", 420), shift("b", "2026-12-15", 420)], nights([["a", 180], ["b", 180]]), new Map([["e1", 300 * 60]]))
    assert.deepEqual([...r.nightWorkers], ["e1"])
    assert.equal(r.byYear?.size, 0)
  })
  it("sur 12 mois : seul un jour de plus de 8 h avec du travail de nuit est signalé", () => {
    const year = new Map([["e1", 300 * 60]])
    const r = nightAlerts([shift("day", "2026-12-14", 540), shift("night", "2026-12-15", 540), shift("short", "2026-12-16", 420)], nights([["night", 120], ["short", 300]]), year)
    assert.deepEqual([...r.longNightDay], ["night"])
  })
  it("sans les heures sur 12 mois : règle d'avant", () => {
    assert.equal(nightAlerts([shift("a", "2026-12-14", 540)], nights([["a", 600]])).nightWorkers.size, 0)
  })
  it("message d'enregistrement : plus de 8 h un jour de nuit", () => {
    const week = [shift("night", "2026-12-15", 540)]
    const night = nightAlerts(week, nights([["night", 120]]), new Map([["e1", 300 * 60]]))
    const bounds = { fromMs: Date.parse("2026-12-13T23:00:00Z"), toMs: Date.parse("2026-12-20T23:00:00Z") }
    assert.match(shiftLegalWarning(legalAlerts(week, [], bounds), week, "night", [], { night }) ?? "", /travailleur de nuit/)
  })
  it("12 mois consécutifs : du lendemain du même jour un an plus tôt au dimanche", () => {
    assert.equal(nightYearStart(parseDay("2026-12-20") as Date).toISOString().slice(0, 10), "2025-12-21")
    assert.equal(nightYearStart(parseDay("2026-01-04") as Date).toISOString().slice(0, 10), "2025-01-05")
  })
})

describe("câblage", () => {
  it("planning de la semaine et message d'enregistrement lisent les heures de nuit sur 12 mois", () => {
    const view = read("src/components/hr-hours/WeekPlanningView.tsx")
    assert.match(view, /nightMinutesOverYear\(prisma, ctx\.companyId, shown, days\[6\], v\.timeZone, nightWindow\(rules\)\)/)
    assert.match(view, /v\.timeZone, nightWindow\(rules\)\)\]\)\), yearNight\)/)
    assert.match(view, /270 h dans la plage de nuit sur les 12 derniers mois/)
    assert.match(view, /night\.byYear\?\.has\(s\.employeeId\) \? "Travailleur de nuit \(270 h de nuit sur 12 mois\)/)
    const service = read("src/lib/hr-hours/legal-limits.service.ts")
    assert.match(service, /nightMinutesOverYear\(db, companyId, \[placed\.employeeId\], sunday, timeZone, nightWindow\(rules\)\)/)
    assert.match(service, /timeZone, nightWindow\(rules\)\)\]\)\), yearNight\)/)
  })
  it("lecture bornée à la société et aux salariés demandés", () => {
    const service = read("src/lib/hr-hours/legal-limits.service.ts")
    const fn = service.slice(service.indexOf("export async function nightMinutesOverYear"), service.indexOf("export async function legalWarningForShift"))
    assert.match(fn, /where: \{ companyId, employeeId: \{ in: \[\.\.\.employeeIds\] \}/)
    assert.doesNotMatch(fn, /\.(create|update|delete|upsert)\(/)
  })
})
