/**
 * Heures RH, lot 48 — contrepartie obligatoire en repos au-delà du contingent annuel (50 % jusqu'à 20 salariés, 100 %
 * au-delà), au rapport d'heures et au classeur Excel. Tests purs et de câblage.
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import ExcelJS from "exceljs"
import { MANDATORY_REST_FULL_ABOVE_HEADCOUNT, buildHoursReport, mandatoryRestMinutes, parseDay } from "@/lib/hr-hours/hr-hours.core"
import { hoursReportWorkbook } from "@/lib/hr-hours/hours-report-xlsx"

describe("contrepartie obligatoire en repos", () => {
  it("rien jusqu'au contingent", () => {
    assert.equal(mandatoryRestMinutes(220 * 60, 5), 0)
    assert.equal(mandatoryRestMinutes(100 * 60, 50), 0)
  })
  it("50 % jusqu'à 20 salariés, 100 % au-delà", () => {
    assert.equal(MANDATORY_REST_FULL_ABOVE_HEADCOUNT, 20)
    assert.equal(mandatoryRestMinutes(230 * 60, 20), 5 * 60)
    assert.equal(mandatoryRestMinutes(230 * 60, 21), 10 * 60)
  })
  it("arrondi à la minute inférieure ; autre contingent possible", () => {
    assert.equal(mandatoryRestMinutes(220 * 60 + 3, 5), 1)
    assert.equal(mandatoryRestMinutes(150 * 60, 30, 130 * 60), 20 * 60)
  })
})

describe("câblage", () => {
  it("service : effectif = salariés actifs de la société", () => {
    const svc = readFileSync("src/lib/hr-hours/hr-hours.service.ts", "utf8")
    assert.match(svc, /const headcount = await db\.employee\.count\(\{ where: \{ companyId, active: true \} \}\)/)
    assert.match(svc, /r\.mandatoryRestMinutes = mandatoryRestMinutes\(r\.yearOvertimeMinutes, headcount(?:, annualQuotaMinutes\(rules\))?\)/)
  })
  it("rapport : « Repos dû » seulement s'il y en a", () => {
    const view = readFileSync("src/components/hr-hours/HoursReportView.tsx", "utf8")
    assert.match(view, /\(r\.mandatoryRestMinutes \?\? 0\) > 0 && \(/)
    assert.match(view, /Repos dû : \{fmtMinutes\(r\.mandatoryRestMinutes \?\? 0\)\}/)
  })
  it("classeur : colonne après les heures supplémentaires de l'année", async () => {
    const from = parseDay("2026-12-01") as Date, to = parseDay("2026-12-31") as Date
    const rows = buildHoursReport({ employees: [{ id: "e1", firstName: "Ana", lastName: "Martin", jobTitle: null }], contracts: [], shifts: [], timeclocks: [], from, to, timeZone: "Europe/Paris" })
    rows[0].yearOvertimeMinutes = 240 * 60
    rows[0].mandatoryRestMinutes = 10 * 60
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load((await hoursReportWorkbook({ rows, mondays: rows[0].weeks.map((w) => w.monday), from, to, companyName: "Société test" })) as unknown as ArrayBuffer)
    const ws = wb.getWorksheet("Heures")
    assert.ok(ws)
    const header = (ws.getRow(3).values as unknown[]).slice(1), line = (ws.getRow(4).values as unknown[]).slice(1)
    const i = header.indexOf("Repos obligatoire dû (au-delà du contingent)")
    assert.equal(i, header.indexOf("Heures supplémentaires depuis le 1er janvier") + 1)
    assert.equal(line[i], 10)
  })
})
