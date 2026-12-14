/**
 * Heures RH, lot 52 — repère « Contingent annuel dépassé » au planning de la semaine (heures supplémentaires prévues
 * depuis le 1er janvier, semaine affichée comprise). Tests purs et de câblage.
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import { addDays, parseDay, yearToDateOvertime, type ShiftLike } from "@/lib/hr-hours/hr-hours.core"

const day = (s: string) => parseDay(s) as Date
const contracts = [{ id: "c", employeeId: "e1", type: "CDI" as const, startDate: day("2026-01-01"), endDate: null, weeklyMinutes: 2100, hourlyRateCents: null, monthlyBaseCents: null }]
const week = (monday: string): ShiftLike[] => [0, 1, 2, 3, 4].map((i) => {
  const d = addDays(day(monday), i).toISOString().slice(0, 10)
  return { id: `${monday}-${i}`, employeeId: "e1", startAt: new Date(`${d}T07:00:00Z`), endAt: new Date(`${d}T15:00:00Z`), breakMinutes: 0 }
})
const svc = readFileSync("src/lib/hr-hours/hr-hours.service.ts", "utf8")
const view = readFileSync("src/components/hr-hours/WeekPlanningView.tsx", "utf8")

describe("contingent au planning", () => {
  it("la semaine affichée compte (cumul jusqu'à son dimanche)", () => {
    const shifts = [...week("2026-01-05"), ...week("2026-01-12")]
    assert.equal(yearToDateOvertime({ employeeIds: ["e1"], contracts, shifts, to: day("2026-01-11"), timeZone: "Europe/Paris" }).get("e1"), 300)
    assert.equal(yearToDateOvertime({ employeeIds: ["e1"], contracts, shifts, to: day("2026-01-18"), timeZone: "Europe/Paris" }).get("e1"), 600)
  })
  it("service : créneaux des salariés affichés, du lundi de la semaine du 1er janvier au dimanche affiché", () => {
    assert.match(svc, /export async function yearOvertimeThroughWeek\(/)
    assert.match(svc, /startAt: \{ gte: localToUtc\(yearMondays\[0\], 0, timeZone\), lt: localToUtc\(addDays\(sunday, 1\), 0, timeZone\) \}/)
  })
  it("planning : calcul seulement si le lot confort est allumé ; repère rouge au-delà de 220 h", () => {
    assert.match(view, /const yearOvertime = comfort \? await yearOvertimeThroughWeek\(prisma, ctx\.companyId, shown, days\[6\], v\.timeZone\) : new Map<string, number>\(\)/)
    assert.match(view, /(?:rules && )?\(yearOvertime\.get\(e\.id\) \?\? 0\) > (?:ANNUAL_OVERTIME_QUOTA_MINUTES|annualQuotaMinutes\(rules\)) && <span className="block text-xs font-semibold text-red-700"/)
    assert.match(view, /Contingent annuel dépassé \(\{fmtMinutes\(yearOvertime\.get\(e\.id\) \?\? 0\)\}\)/)
  })
})
