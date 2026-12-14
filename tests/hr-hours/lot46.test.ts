/**
 * Heures RH, lot 46 — heures supplémentaires depuis le 1er janvier, comparées au contingent annuel légal de 220 h
 * (D3121-24), au rapport d'heures et au classeur Excel. Tests purs et de câblage.
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import ExcelJS from "exceljs"
import { ANNUAL_OVERTIME_QUOTA_MINUTES, addDays, buildHoursReport, parseDay, yearToDateOvertime, type ShiftLike } from "@/lib/hr-hours/hr-hours.core"
import { hoursReportWorkbook } from "@/lib/hr-hours/hours-report-xlsx"

const day = (s: string) => parseDay(s) as Date
const TZ = "Europe/Paris"
const contracts = [{ id: "c", employeeId: "e1", type: "CDI" as const, startDate: day("2026-01-01"), endDate: null, weeklyMinutes: 2100, hourlyRateCents: null, monthlyBaseCents: null }]
/** Une semaine de 5 × 8 h (40 h, donc 5 h supplémentaires) à partir du lundi donné, en heure d'hiver. */
const week = (monday: string): ShiftLike[] => [0, 1, 2, 3, 4].map((i) => {
  const d = addDays(day(monday), i).toISOString().slice(0, 10)
  return { id: `${monday}-${i}`, employeeId: "e1", startAt: new Date(`${d}T07:00:00Z`), endAt: new Date(`${d}T15:00:00Z`), breakMinutes: 0 }
})

describe("contingent annuel", () => {
  it("220 h", () => assert.equal(ANNUAL_OVERTIME_QUOTA_MINUTES, 13200))
  it("semaines entières terminées depuis le 1er janvier jusqu'à la fin de la période", () => {
    // Semaine du 29 décembre 2025 (se termine le 4 janvier 2026 : comptée), 5 et 12 janvier ; celle du 26 janvier se termine le 1er février.
    const shifts = [...week("2025-12-29"), ...week("2026-01-05"), ...week("2026-01-12"), ...week("2026-01-26")]
    assert.equal(yearToDateOvertime({ employeeIds: ["e1"], contracts, shifts, to: day("2026-01-31"), timeZone: TZ }).get("e1"), 15 * 60)
    assert.equal(yearToDateOvertime({ employeeIds: ["e1"], contracts, shifts, to: day("2026-02-28"), timeZone: TZ }).get("e1"), 20 * 60)
  })
  it("l'année d'avant ne compte pas ; un salarié sans créneau a 0", () => {
    const m = yearToDateOvertime({ employeeIds: ["e1", "e2"], contracts, shifts: week("2025-12-15"), to: day("2026-01-31"), timeZone: TZ })
    assert.equal(m.get("e1"), 0)
    assert.equal(m.get("e2"), 0)
  })
})

describe("classeur et écran", () => {
  it("colonne « Heures supplémentaires depuis le 1er janvier » après les heures supplémentaires", async () => {
    const from = day("2026-01-01"), to = day("2026-01-31")
    const rows = buildHoursReport({ employees: [{ id: "e1", firstName: "Ana", lastName: "Martin", jobTitle: null }], contracts, shifts: week("2026-01-05"), timeclocks: [], from, to, timeZone: TZ })
    rows[0].yearOvertimeMinutes = 230 * 60
    const buffer = await hoursReportWorkbook({ rows, mondays: rows[0].weeks.map((w) => w.monday), from, to, companyName: "Société test" })
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(buffer as unknown as ArrayBuffer)
    const ws = wb.getWorksheet("Heures")
    assert.ok(ws)
    const header = (ws.getRow(3).values as unknown[]).slice(1)
    const line = (ws.getRow(4).values as unknown[]).slice(1)
    const i = header.indexOf("Heures supplémentaires depuis le 1er janvier")
    assert.equal(i, header.indexOf("Heures supplémentaires") + 1)
    assert.equal(line[i], 230)
  })
  it("rapport : « Année : … / 220 h » sous les heures supplémentaires, en rouge au-delà du contingent", () => {
    const view = readFileSync("src/components/hr-hours/HoursReportView.tsx", "utf8")
    assert.match(view, /Année : \{fmtMinutes\(r\.yearOvertimeMinutes \?\? 0\)\} \/ (?:220|\{annualQuotaMinutes\(rules\) \/ 60\}) h/)
    assert.match(view, /\(r\.yearOvertimeMinutes \?\? 0\) > (?:ANNUAL_OVERTIME_QUOTA_MINUTES|annualQuotaMinutes\(rules\)) \? "font-semibold text-red-700"/)
  })
  it("service : créneaux de l'année des seuls salariés du rapport", () => {
    const svc = readFileSync("src/lib/hr-hours/hr-hours.service.ts", "utf8")
    assert.match(svc, /employeeId: \{ in: ids \}, startAt: \{ gte: localToUtc\(yearMondays\[0\], 0, timeZone\), lt: wideTo \}/)
    assert.match(svc, /r\.yearOvertimeMinutes = year\.get\(r\.employee\.id\) \?\? 0/)
  })
})
