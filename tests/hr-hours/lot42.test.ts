/**
 * Heures RH, lot 42 — heures du 1er mai (jour chômé, payé double s'il est travaillé, L3133-6) dans le rapport d'heures
 * et son classeur Excel, quel que soit le choix des jours fériés retenus. Tests purs et de câblage.
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import ExcelJS from "exceljs"
import { buildHoursReport, parseDay, type ShiftLike } from "@/lib/hr-hours/hr-hours.core"
import { hoursReportWorkbook } from "@/lib/hr-hours/hours-report-xlsx"

const day = (s: string) => parseDay(s) as Date
// Mai 2026, heure d'été (UTC+2). Vendredi 1er mai.
const shift = (id: string, start: string, end: string): ShiftLike => ({ id, employeeId: "e1", startAt: new Date(start), endAt: new Date(end), breakMinutes: 0 })
const shifts = [
  shift("a", "2026-04-30T07:00:00Z", "2026-04-30T15:00:00Z"), // jeudi 30 avril : hors période
  shift("b", "2026-05-01T06:00:00Z", "2026-05-01T12:00:00Z"), // 1er mai, 6 h
  shift("c", "2026-04-30T21:30:00Z", "2026-05-01T01:30:00Z"), // commence le 30 avril à 23 h 30 : compté avec avril (hors période)
  shift("d", "2026-05-01T21:00:00Z", "2026-05-02T00:00:00Z"), // commence le 1er mai à 23 h : 1 h avant minuit (lot 60)
  shift("e", "2026-05-04T06:00:00Z", "2026-05-04T13:00:00Z"), // lundi ordinaire
]
const base = {
  employees: [{ id: "e1", firstName: "Ana", lastName: "Martin", jobTitle: null }],
  contracts: [{ id: "c", employeeId: "e1", type: "CDI" as const, startDate: day("2026-01-01"), endDate: null, weeklyMinutes: 2100, hourlyRateCents: null, monthlyBaseCents: null }],
  shifts, timeclocks: [], from: day("2026-05-01"), to: day("2026-05-31"), timeZone: "Europe/Paris",
}

describe("rapport d'heures : heures du 1er mai", () => {
  it("heures qui tombent le 1er mai, au jour local de la société (lot 60 : à l'heure près)", () => {
    assert.equal(buildHoursReport(base)[0].mayDayMinutes, 7 * 60)
  })
  it("comptées même si le 1er mai n'est pas retenu comme férié, ou sans liste de fériés", () => {
    assert.equal(buildHoursReport({ ...base, isHoliday: () => false })[0].mayDayMinutes, 420)
    assert.equal(buildHoursReport({ ...base, isHoliday: () => false })[0].holidayMinutes, 0)
  })
  it("rien un autre mois", () => {
    assert.equal(buildHoursReport({ ...base, from: day("2026-06-01"), to: day("2026-06-30") })[0].mayDayMinutes, 0)
  })
})

describe("classeur et écran", () => {
  it("colonne « Heures du 1er mai (payé double) » en heures décimales", async () => {
    const rows = buildHoursReport(base)
    const buffer = await hoursReportWorkbook({ rows, mondays: rows[0].weeks.map((w) => w.monday), from: base.from, to: base.to, companyName: "Société test" })
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(buffer as unknown as ArrayBuffer)
    const ws = wb.getWorksheet("Heures")
    assert.ok(ws)
    const header = (ws.getRow(3).values as unknown[]).slice(1)
    const line = (ws.getRow(4).values as unknown[]).slice(1)
    const i = header.indexOf("Heures du 1er mai (payé double)")
    assert.ok(i > header.indexOf("Heures un jour férié"))
    assert.equal(line[i], 7)
  })
  it("le rapport l'affiche sous les heures fériées, seulement s'il y en a", () => {
    const view = readFileSync("src/components/hr-hours/HoursReportView.tsx", "utf8")
    assert.match(view, /r\.mayDayMinutes > 0 && <span[^>]*>1er mai : \{fmtMinutes\(r\.mayDayMinutes\)\}/)
  })
})
