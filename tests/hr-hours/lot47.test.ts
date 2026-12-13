/**
 * Heures RH, lot 47 — heures supplémentaires pointées depuis le 1er janvier dans la pré-paie, face au contingent annuel
 * de 220 h. Tests purs et de câblage.
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import { computeHoursDetail, yearOvertimeMinutes } from "@/lib/payroll-prep/payroll-detail.core"
import { addDays, parseDay } from "@/lib/hr-hours/hr-hours.core"

const TZ = "Europe/Paris"
const weekly = [{ employeeId: "e1", startDate: parseDay("2026-01-01") as Date, endDate: null, weeklyMinutes: 2100 }]
/** 5 jours de 8 h (40 h : 5 h supplémentaires) à partir du lundi donné. */
const week = (monday: string) => [0, 1, 2, 3, 4].map((i) => {
  const d = addDays(parseDay(monday) as Date, i).toISOString().slice(0, 10)
  return { employeeId: "e1", day: d, startAt: new Date(`${d}T07:00:00Z`), endAt: new Date(`${d}T15:00:00Z`) }
})

describe("pré-paie : heures supplémentaires de l'année", () => {
  // Semaines du 29/12/2025 (dimanche 4 janvier : janvier), 26/01 (dimanche 1er février : février), 2/03 (mars).
  const segments = [...week("2025-12-29"), ...week("2026-01-26"), ...week("2026-03-02")]
  it("somme des mois du 1er janvier à la fin du mois de la période", () => {
    assert.equal(yearOvertimeMinutes(2026, 1, segments, weekly, TZ).get("e1"), 300)
    assert.equal(yearOvertimeMinutes(2026, 2, segments, weekly, TZ).get("e1"), 600)
    assert.equal(yearOvertimeMinutes(2026, 3, segments, weekly, TZ).get("e1"), 900)
  })
  it("égale la somme des parts à 25 % et 50 % de chaque mois", () => {
    const sum = [1, 2, 3].reduce((t, m) => { const d = computeHoursDetail(2026, m, segments, weekly, TZ).get("e1"); return t + (d ? d.overtime25Minutes + d.overtime50Minutes : 0) }, 0)
    assert.equal(yearOvertimeMinutes(2026, 3, segments, weekly, TZ).get("e1"), sum)
  })
  it("absente sans heures supplémentaires", () => {
    assert.equal(yearOvertimeMinutes(2026, 12, [], weekly, TZ).has("e1"), false)
  })
  it("service : pointages lus depuis la semaine du 1er janvier, cumul ajouté au détail", () => {
    const svc = readFileSync("src/lib/payroll-prep/prepay.service.ts", "utf8")
    assert.match(svc, /const wideStart = payroll \? mondayOf\(parseDay\(`\$\{period\.year\}-01-01`\) as Date\) : start/)
    assert.match(svc, /details\.set\(id, \{ \.\.\.\(details\.get\(id\) \?\? NO_HOURS\), yearOvertimeMinutes: minutes[ ,}]/)
  })
  it("page : « Année : … / 220 » sous les heures à 50 %, en rouge au-delà du contingent", () => {
    const page = readFileSync("src/app/(dashboard)/pre-paie/[periodId]/page.tsx", "utf8")
    assert.match(page, /\(l\.hours\?\.yearOvertimeMinutes \?\? 0\) > \(?(?:l\.hours\?\.yearOvertimeQuotaMinutes \?\? )?ANNUAL_OVERTIME_QUOTA_MINUTES\)? \? "font-semibold text-red-700"/)
    assert.match(page, /Année : \{hoursDecimal\(l\.hours\?\.yearOvertimeMinutes \?\? 0\)\} \/ (?:220|\{\(l\.hours\?\.yearOvertimeQuotaMinutes \?\? ANNUAL_OVERTIME_QUOTA_MINUTES\) \/ 60\})/)
  })
})
