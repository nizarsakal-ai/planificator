/**
 * Heures RH, lot 59 — repos hebdomadaire de 35 h à cheval sur deux semaines : compté en entier s'il a au moins 24 h
 * dans la semaine. Vue de la semaine et message d'enregistrement. Tests purs et de câblage.
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import { legalAlerts, longestRestMinutes, MIN_WEEKLY_REST_MINUTES, shiftLegalWarning, type TimedShift, type WeekBounds } from "@/lib/hr-hours/legal-limits.core"

const H = 3_600_000
const at = (day: string, hour: number) => Date.parse(`${day}T00:00:00Z`) + hour * H
const shift = (id: string, day: string, from: number, to: number, employeeId = "e1"): TimedShift =>
  ({ id, employeeId, day, startMs: at(day, from), endMs: at(day, to), workMinutes: (to - from) * 60, breakMinutes: 30 })
const DAYS = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20"]
const civil: WeekBounds = { fromMs: at(DAYS[0], 0), toMs: at("2026-12-21", 0) }
const reach: WeekBounds = { ...civil, restReachMinutes: MIN_WEEKLY_REST_MINUTES }
// Lundi à samedi 8 h – 20 h : 28 h de repos dans la semaine (samedi 20 h → lundi 0 h).
const monToSat = DAYS.slice(0, 6).map((d, i) => shift(`s${i}`, d, 8, 20))

describe("repos de 35 h à cheval sur deux semaines", () => {
  it("sans portée : repos coupé au lundi 0 h, signalé comme avant", () => {
    assert.deepEqual([...legalAlerts(monToSat, [], civil).noWeeklyRest], ["e1"])
  })
  it("lundi suivant à 8 h : 36 h du samedi 20 h, non signalé", () => {
    assert.equal(legalAlerts(monToSat, [], reach, undefined, [shift("n", "2026-12-21", 8, 12)]).noWeeklyRest.size, 0)
  })
  it("lundi suivant à 6 h : 34 h, signalé", () => {
    assert.deepEqual([...legalAlerts(monToSat, [], reach, undefined, [shift("n", "2026-12-21", 6, 12)]).noWeeklyRest], ["e1"])
  })
  it("rien la semaine suivante : le repos continue, non signalé", () => {
    assert.equal(legalAlerts(monToSat, [], reach).noWeeklyRest.size, 0)
  })
  it("repos commencé la semaine d'avant : compté s'il a 24 h dans la semaine", () => {
    // Samedi d'avant 20 h, rien jusqu'au mardi 8 h : 24 h dans l'ancienne semaine + 32 h dans celle-ci.
    const week = DAYS.slice(1).map((d, i) => shift(`t${i}`, d, 8, 20))
    const before = [shift("p", "2026-12-12", 8, 20)]
    assert.equal(legalAlerts(week, before, reach).noWeeklyRest.size, 0)
    assert.equal(longestRestMinutes([...before, ...week], reach), 60 * 60)
  })
  it("moins de 24 h dans la semaine : le repos de la semaine d'avant ne compte pas", () => {
    // Repos du vendredi d'avant 20 h au lundi 20 h (72 h), mais 20 h seulement dans la semaine ; ensuite chaque jour.
    const before = [shift("p", "2026-12-11", 8, 20)]
    const week = [shift("m", DAYS[0], 20, 23), ...DAYS.slice(1).map((d, i) => shift(`t${i}`, d, 8, 23))]
    assert.deepEqual([...legalAlerts(week, before, reach).noWeeklyRest], ["e1"])
  })
  it("message d'enregistrement : plus de « pas de repos de 35 h » si le lundi suivant commence à 8 h", () => {
    const after = [shift("n", "2026-12-21", 8, 12)]
    assert.doesNotMatch(shiftLegalWarning(legalAlerts(monToSat, [], reach, undefined, after), monToSat, "s5", after) ?? "", /pas de repos de 35 h/)
    assert.match(shiftLegalWarning(legalAlerts(monToSat, [], civil), monToSat, "s5") ?? "", /pas de repos de 35 h/)
  })
})

describe("câblage", () => {
  const view = readFileSync("src/components/hr-hours/WeekPlanningView.tsx", "utf8")
  const svc = readFileSync("src/lib/hr-hours/legal-limits.service.ts", "utf8")
  it("vue de la semaine : 35 h avant et après, portée donnée", () => {
    assert.match(view, /shiftsJustBefore\(prisma, ctx\.companyId, shown, v\.from, v\.timeZone, MIN_WEEKLY_REST_MINUTES\)/)
    assert.match(view, /restReachMinutes: MIN_WEEKLY_REST_MINUTES/)
    assert.match(view, /shiftsJustAfter\(prisma, ctx\.companyId, shown, v\.to, v\.timeZone\)/)
  })
  it("service : semaine suivante bornée à la société et aux salariés demandés", () => {
    assert.match(svc, /where: \{ companyId, employeeId: \{ in: \[\.\.\.employeeIds\] \}, startAt: \{ gte: to, lt: new Date\(to\.getTime\(\) \+ lookaheadMinutes \* 60_000\) \} \}/)
    assert.match(svc, /legalAlerts\(week, before, bounds, twelveWeeks, after\)/)
  })
})
