/**
 * Heures RH, lot 53 — contingent annuel d'heures supplémentaires réglable par société (convention collective).
 * Vide : 220 h légales. Tests purs et de câblage.
 */
import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
import { describe, it } from "node:test"
import { LEGAL_HOURS_RULES, annualQuotaMinutes, isLegalRules, planHoursRules, quotaPhrase, rulesFromRow } from "@/lib/hr-hours/hours-rules.core"
import { mandatoryRestMinutes } from "@/lib/hr-hours/hr-hours.core"

const base = { cap: "TENTH", complementaryRate: "", overtimeRate: "" }
const read = (p: string) => readFileSync(p, "utf8")

describe("contingent : saisie et lecture", () => {
  it("vide ou 220 : règle légale", () => {
    for (const q of [undefined, "", " 220 ", "220 h"]) {
      const p = planHoursRules({ ...base, annualQuota: q })
      assert.ok(p.ok && p.value.annualOvertimeQuotaHours === null && isLegalRules(p.value), String(q))
    }
    assert.equal(annualQuotaMinutes(LEGAL_HOURS_RULES), 220 * 60)
    assert.equal(quotaPhrase(LEGAL_HOURS_RULES), "contingent annuel légal de 220 h")
  })
  it("chiffre de la convention de 50 à 600 h", () => {
    const p = planHoursRules({ ...base, annualQuota: "300" })
    assert.ok(p.ok)
    if (!p.ok) return
    assert.equal(p.value.annualOvertimeQuotaHours, 300)
    assert.equal(isLegalRules(p.value), false)
    assert.equal(annualQuotaMinutes(p.value), 300 * 60)
    assert.equal(quotaPhrase(p.value), "contingent annuel de 300 h fixé par votre convention")
    for (const bad of ["49", "601", "12,5", "abc", "-100"]) assert.equal(planHoursRules({ ...base, annualQuota: bad }).ok, false, bad)
  })
  it("ligne enregistrée : hors bornes ou 220 → règle légale", () => {
    const row = { complementaryCap: "TENTH", complementaryRatePct: null, overtimeRatePct: null }
    assert.equal(rulesFromRow({ ...row, annualOvertimeQuotaHours: 130 }).annualOvertimeQuotaHours, 130)
    assert.equal(rulesFromRow({ ...row, annualOvertimeQuotaHours: 10 }).annualOvertimeQuotaHours, null)
    assert.equal(rulesFromRow({ ...row, annualOvertimeQuotaHours: 220 }).annualOvertimeQuotaHours, null)
    assert.equal(rulesFromRow(row).annualOvertimeQuotaHours, null)
  })
  it("repos dû calculé au-delà du contingent de la convention", () => {
    assert.equal(mandatoryRestMinutes(150 * 60, 5, annualQuotaMinutes({ annualOvertimeQuotaHours: 130 })), 10 * 60)
    assert.equal(mandatoryRestMinutes(150 * 60, 5, annualQuotaMinutes({ annualOvertimeQuotaHours: null })), 0)
  })
})

describe("contingent : câblage", () => {
  it("migration : une colonne facultative bornée en base, rien d'autre", () => {
    const dirs = readdirSync("prisma/migrations").filter((d) => /^\d{14}_/.test(d)).sort()
    assert.ok(dirs.includes("20270101090000_hr_hours_annual_quota"))
    const sql = read("prisma/migrations/20270101090000_hr_hours_annual_quota/migration.sql").split("\n").filter((l) => !l.trim().startsWith("--")).join("\n")
    assert.deepEqual([...new Set([...sql.matchAll(/ALTER TABLE "([a-z_]+)"/g)].map((m) => m[1]))], ["hr_hours_rules"])
    assert.match(sql, /ADD COLUMN "annualOvertimeQuotaHours" INTEGER;/)
    assert.match(sql, /CHECK \("annualOvertimeQuotaHours" IS NULL OR "annualOvertimeQuotaHours" BETWEEN 50 AND 600\)/)
    assert.doesNotMatch(sql, /DROP|UPDATE|DELETE/)
  })
  it("enregistré, relu, saisi dans les réglages", () => {
    assert.match(read("src/lib/payroll-prep/payroll-detail.service.ts"), /annualOvertimeQuotaHours: rules\.annualOvertimeQuotaHours \?\? null/)
    assert.match(read("src/lib/hr-hours/hours-rules.service.ts"), /annualOvertimeQuotaHours: true/)
    assert.match(read("src/lib/actions/hr-payroll.actions.ts"), /const annualQuota = champ\(form, "annualOvertimeQuotaHours", 6\) \?\? undefined/)
    assert.match(read("src/app/(dashboard)/pre-paie/reglages/page.tsx"), /name="annualOvertimeQuotaHours"[\s\S]*defaultValue=\{rules\.annualOvertimeQuotaHours \?\? ""\}/)
  })
  it("rapport, pré-paie et planning appliquent le contingent de la société", () => {
    assert.match(read("src/lib/hr-hours/hr-hours.service.ts"), /mandatoryRestMinutes\(r\.yearOvertimeMinutes, headcount, annualQuotaMinutes\(rules\)\)/)
    assert.match(read("src/components/hr-hours/HoursReportView.tsx"), /\/ \{annualQuotaMinutes\(rules\) \/ 60\} h/)
    const prepay = read("src/lib/payroll-prep/prepay.service.ts")
    assert.match(prepay, /const quota = annualQuotaMinutes\(rules\)/)
    assert.match(prepay, /yearOvertimeQuotaMinutes: quota/)
    assert.match(read("src/app/(dashboard)/pre-paie/[periodId]/page.tsx"), /l\.hours\?\.yearOvertimeQuotaMinutes \?\? ANNUAL_OVERTIME_QUOTA_MINUTES/)
    assert.match(read("src/components/hr-hours/WeekPlanningView.tsx"), /rules && \(yearOvertime\.get\(e\.id\) \?\? 0\) > annualQuotaMinutes\(rules\)/)
  })
})
