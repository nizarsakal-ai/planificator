/**
 * Heures RH, lot 36 — 44 h en moyenne sur 12 semaines consécutives (L3121-22), signalées dans le planning de la
 * semaine. Information seule. Tests purs et de câblage.
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import { AVERAGE_WEEKS, legalAlerts, legalAlertsLabel, MAX_AVERAGE_WEEKLY_MINUTES, type TimedShift } from "@/lib/hr-hours/legal-limits.core"

const read = (p: string) => readFileSync(p, "utf8")
const H = 3_600_000
const shift = (id: string, employeeId = "e1"): TimedShift => ({
  id, employeeId, day: "2026-12-14", startMs: Date.parse("2026-12-14T08:00:00Z"), endMs: Date.parse("2026-12-14T08:00:00Z") + 7 * H, workMinutes: 420,
})

describe("44 h en moyenne sur 12 semaines", () => {
  it("528 h sur 12 semaines (44 h pile) : non ; une minute de plus : signalé avec sa moyenne", () => {
    assert.equal(AVERAGE_WEEKS, 12)
    assert.equal(MAX_AVERAGE_WEEKLY_MINUTES, 44 * 60)
    assert.equal(legalAlerts([shift("a")], [], undefined, new Map([["e1", 528 * 60]])).longAverage.size, 0)
    const r = legalAlerts([shift("a")], [], undefined, new Map([["e1", 46 * 12 * 60]]))
    assert.deepEqual([...r.longAverage], [["e1", 46 * 60]])
  })
  it("une semaine sans créneau compte pour 0 h : le total est toujours divisé par 12", () => {
    // 11 semaines à 48 h, la 12e vide : 44 h de moyenne, non signalé.
    assert.equal(legalAlerts([shift("a")], [], undefined, new Map([["e1", 11 * 48 * 60]])).longAverage.size, 0)
  })
  it("seuls les salariés planifiés dans la semaine affichée ; sans totaux, rien n'est calculé", () => {
    const totals = new Map([["e1", 50 * 12 * 60], ["e2", 50 * 12 * 60]])
    assert.deepEqual([...legalAlerts([shift("a")], [], undefined, totals).longAverage.keys()], ["e1"])
    assert.equal(legalAlerts([shift("a")]).longAverage.size, 0)
    assert.equal(legalAlerts([shift("a")], [], undefined, new Map([["e1", -5]])).longAverage.size, 0)
  })
  it("bandeau : la règle est dite, au pluriel si besoin", () => {
    const totals = new Map([["e1", 50 * 12 * 60], ["e2", 47 * 12 * 60]])
    const label = legalAlertsLabel(legalAlerts([shift("a"), shift("b", "e2")], [], undefined, totals)) ?? ""
    assert.match(label, /2 salariés au-delà de 44 h en moyenne sur 12 semaines/)
    assert.match(legalAlertsLabel(legalAlerts([shift("a")], [], undefined, new Map([["e1", 50 * 12 * 60]]))) ?? "", /1 salarié au-delà de 44 h en moyenne/)
  })
})

describe("câblage", () => {
  const v = read("src/components/hr-hours/WeekPlanningView.tsx")
  const svc = read("src/lib/hr-hours/legal-limits.service.ts")
  it("totaux des 12 semaines lus pour les salariés affichés, derrière le drapeau du confort", () => {
    assert.match(v, /await workMinutesOverTwelveWeeks\(prisma, ctx\.companyId, shown, monday, v\.timeZone\)(, await shiftsJustAfter\([^)]*\))?\)\s+: legalAlerts\(\[\]\)/)
    assert.match(v, /legal\.longAverage\.has\(e\.id\)/)
    assert.match(v, /Moyenne au-delà de 44 h sur 12 semaines/)
  })
  it("lecture bornée à la société et aux salariés demandés, paramètres liés, aucune écriture", () => {
    assert.match(svc, /WHERE "companyId" = \$\{companyId\} AND "employeeId" IN \(\$\{Prisma\.join\(\[\.\.\.employeeIds\]\)\}\) AND "startAt" >= \$\{start\} AND "startAt" < \$\{end\}/)
    assert.match(svc, /addDays\(monday, -7 \* \(AVERAGE_WEEKS - 1\)\)/)
    assert.doesNotMatch(svc, /queryRawUnsafe|executeRaw|\.(create|update|delete|upsert)\w*\(/)
  })
})
