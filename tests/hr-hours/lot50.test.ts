/**
 * Heures RH, lot 50 — repos compensateurs pris dans l'année, déduits du repos obligatoire dû (rapport et classeur).
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import ExcelJS from "exceljs"
import { buildHoursReport, parseDay } from "@/lib/hr-hours/hr-hours.core"
import { hoursReportWorkbook } from "@/lib/hr-hours/hours-report-xlsx"
import { DEFAULT_REST_DAY_MINUTES, compRestTakenMinutes, remainingRestMinutes } from "@/lib/hr-hours/mandatory-rest.core"

const d = (s: string) => parseDay(s) as Date
const contracts = [{ employeeId: "e1", startDate: d("2026-01-01"), endDate: null, weeklyMinutes: 2100 }, { employeeId: "e2", startDate: d("2026-01-01"), endDate: null, weeklyMinutes: 1200 }]
const to = d("2026-12-31")

describe("repos compensateurs pris", () => {
  it("jours du lundi au vendredi × journée du contrat (35 h : 7 h ; 20 h : 4 h)", () => {
    // Lundi 7 → vendredi 11 décembre : 5 jours.
    const m = compRestTakenMinutes([{ employeeId: "e1", startDate: d("2026-12-07"), endDate: d("2026-12-11") }, { employeeId: "e2", startDate: d("2026-12-07"), endDate: d("2026-12-08") }], contracts, to)
    assert.equal(m.get("e1"), 5 * 7 * 60)
    assert.equal(m.get("e2"), 2 * 4 * 60)
  })
  it("demi-journée ; week-end et fériés non comptés ; l'année d'avant non plus", () => {
    const m = compRestTakenMinutes([
      { employeeId: "e1", startDate: d("2026-12-11"), endDate: d("2026-12-11"), endsAtNoon: true },
      { employeeId: "e1", startDate: d("2026-12-25"), endDate: d("2026-12-27") },
      { employeeId: "e1", startDate: d("2025-12-29"), endDate: d("2026-01-02") },
    ], contracts, to)
    // 0,5 j (matin du 11) + 0 (Noël férié, samedi, dimanche) + 1 j (2 janvier ; 1er janvier férié, décembre 2025 exclu).
    assert.equal(m.get("e1"), 1.5 * 7 * 60)
  })
  it("sans contrat : 7 h par jour", () => {
    assert.equal(compRestTakenMinutes([{ employeeId: "x", startDate: d("2026-12-07"), endDate: d("2026-12-07") }], contracts, to).get("x"), DEFAULT_REST_DAY_MINUTES)
  })
  it("reste jamais négatif", () => {
    assert.equal(remainingRestMinutes(600, 240), 360)
    assert.equal(remainingRestMinutes(600, 900), 0)
  })
})

describe("câblage", () => {
  it("service : repos validés de l'année, salariés qui doivent du repos seulement", () => {
    const svc = readFileSync("src/lib/hr-hours/hr-hours.service.ts", "utf8")
    assert.match(svc, /type: "COMP_REST", status: "APPROVED"/)
    assert.match(svc, /const owing = rows\.filter\(\(r\) => \(r\.mandatoryRestMinutes \?\? 0\) > 0\)/)
  })
  it("rapport : « pris … · reste … »", () => {
    const view = readFileSync("src/components/hr-hours/HoursReportView.tsx", "utf8")
    assert.match(view, /pris \{fmtMinutes\(r\.restTakenMinutes\)\} · reste \{fmtMinutes\(remainingRestMinutes\(r\.mandatoryRestMinutes \?\? 0, r\.restTakenMinutes\)\)\}/)
  })
  it("classeur : colonne après le repos dû", async () => {
    const from = d("2026-12-01")
    const rows = buildHoursReport({ employees: [{ id: "e1", firstName: "Ana", lastName: "Martin", jobTitle: null }], contracts: [], shifts: [], timeclocks: [], from, to, timeZone: "Europe/Paris" })
    Object.assign(rows[0], { yearOvertimeMinutes: 240 * 60, mandatoryRestMinutes: 10 * 60, restTakenMinutes: 7 * 60 })
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load((await hoursReportWorkbook({ rows, mondays: rows[0].weeks.map((w) => w.monday), from, to, companyName: "Société test" })) as unknown as ArrayBuffer)
    const ws = wb.getWorksheet("Heures")
    assert.ok(ws)
    const header = (ws.getRow(3).values as unknown[]).slice(1), line = (ws.getRow(4).values as unknown[]).slice(1)
    const i = header.indexOf("Repos compensateur pris depuis le 1er janvier")
    assert.equal(i, header.indexOf("Repos obligatoire dû (au-delà du contingent)") + 1)
    assert.equal(line[i], 7)
  })
})
