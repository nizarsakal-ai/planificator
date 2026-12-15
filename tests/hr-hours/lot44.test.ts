/**
 * Heures RH, lot 44 — heures du dimanche au rapport d'heures et au classeur Excel (pour une majoration prévue par la
 * convention ou le contrat). Tests purs et de câblage.
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import ExcelJS from "exceljs"
import { buildHoursReport, parseDay, type ShiftLike } from "@/lib/hr-hours/hr-hours.core"
import { hoursReportWorkbook } from "@/lib/hr-hours/hours-report-xlsx"

const day = (s: string) => parseDay(s) as Date
// Décembre 2026, heure d'hiver (UTC+1). Dimanche 13 décembre.
const shift = (id: string, start: string, end: string): ShiftLike => ({ id, employeeId: "e1", startAt: new Date(start), endAt: new Date(end), breakMinutes: 0 })
const shifts = [
  shift("a", "2026-12-12T08:00:00Z", "2026-12-12T12:00:00Z"), // samedi
  shift("b", "2026-12-13T08:00:00Z", "2026-12-13T13:00:00Z"), // dimanche, 5 h
  shift("c", "2026-12-12T22:30:00Z", "2026-12-13T02:30:00Z"), // commence samedi à 23 h 30 : 3 h 30 le dimanche (lot 60)
  shift("d", "2026-12-13T22:00:00Z", "2026-12-14T01:00:00Z"), // commence dimanche à 23 h : 1 h avant minuit (lot 60)
  shift("e", "2026-12-27T08:00:00Z", "2026-12-27T10:00:00Z"), // autre dimanche, 2 h
]
const base = {
  employees: [{ id: "e1", firstName: "Ana", lastName: "Martin", jobTitle: null }],
  contracts: [{ id: "c", employeeId: "e1", type: "CDI" as const, startDate: day("2026-01-01"), endDate: null, weeklyMinutes: 2100, hourlyRateCents: null, monthlyBaseCents: null }],
  shifts, timeclocks: [], from: day("2026-12-01"), to: day("2026-12-31"), timeZone: "Europe/Paris",
}

describe("rapport d'heures : heures du dimanche", () => {
  it("heures qui tombent un dimanche, au jour local de la société (lot 60 : à l'heure près)", () => {
    assert.equal(buildHoursReport(base)[0].sundayMinutes, 11 * 60 + 30)
  })
  it("hors période : seul le créneau commencé dans la période apporte ses heures du dimanche", () => {
    assert.equal(buildHoursReport({ ...base, from: day("2026-12-01"), to: day("2026-12-12") })[0].sundayMinutes, 210)
    assert.equal(buildHoursReport({ ...base, from: day("2026-12-01"), to: day("2026-12-11") })[0].sundayMinutes, 0)
  })
})

describe("classeur et écran", () => {
  it("colonne « Heures du dimanche » juste après les heures de nuit", async () => {
    const rows = buildHoursReport(base)
    const buffer = await hoursReportWorkbook({ rows, mondays: rows[0].weeks.map((w) => w.monday), from: base.from, to: base.to, companyName: "Société test" })
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(buffer as unknown as ArrayBuffer)
    const ws = wb.getWorksheet("Heures")
    assert.ok(ws)
    const header = (ws.getRow(3).values as unknown[]).slice(1)
    const line = (ws.getRow(4).values as unknown[]).slice(1)
    const i = header.indexOf("Heures du dimanche")
    assert.equal(i, header.indexOf("Heures de nuit") + 1)
    assert.equal(line[i], 11.5)
  })
  it("le rapport a une colonne « Dim. » avec son total, et le groupe « Total prévu » s'élargit", () => {
    const view = readFileSync("src/components/hr-hours/HoursReportView.tsx", "utf8")
    assert.match(view, />Dim\.<\/abbr>/)
    assert.match(view, /fmtMinutes\(r\.sundayMinutes\)/)
    assert.match(view, /fmtMinutes\(total\(\(r\) => r\.sundayMinutes\)\)/)
    assert.match(view, /colSpan=\{8\} className="border-l px-3 py-1 text-center">Total prévu/)
  })
})
