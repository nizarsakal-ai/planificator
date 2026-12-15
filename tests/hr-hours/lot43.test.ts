/**
 * Heures RH, lot 43 — heures pointées un 1er mai (payées double, L3133-6) dans le détail de la pré-paie, quel que soit le
 * choix des jours fériés retenus. Pas encore d'élément d'export à part (il faudrait une migration). Tests purs et de câblage.
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import { computeHoursDetail, elementValues, PAYROLL_ELEMENTS } from "@/lib/payroll-prep/payroll-detail.core"
import { parseDay } from "@/lib/hr-hours/hr-hours.core"
import { LEGAL_HOURS_RULES } from "@/lib/hr-hours/hours-rules.core"

const TZ = "Europe/Paris"
const seg = (day: string, from: string, to: string) => ({ employeeId: "e1", day, startAt: new Date(`${from}Z`), endAt: new Date(`${to}Z`) })
const weekly = [{ employeeId: "e1", startDate: parseDay("2026-01-01") as Date, endDate: null, weeklyMinutes: 2100 }]
const segments = [
  seg("2026-04-30", "2026-04-30T06:00:00", "2026-04-30T13:00:00"),
  seg("2026-05-01", "2026-05-01T06:00:00", "2026-05-01T12:00:00"), // 6 h
  seg("2026-05-04", "2026-05-04T06:00:00", "2026-05-04T13:00:00"),
]

describe("pré-paie : heures du 1er mai", () => {
  it("comptées à part, en plus des heures fériées", () => {
    const d = computeHoursDetail(2026, 5, segments, weekly, TZ).get("e1")
    assert.equal(d?.mayDayMinutes, 360)
    assert.equal(d?.holidayMinutes, 360)
  })
  it("même si le 1er mai n'est pas retenu comme férié par la convention", () => {
    const d = computeHoursDetail(2026, 5, segments, weekly, TZ, { ...LEGAL_HOURS_RULES, holidayMask: 1 }).get("e1")
    assert.equal(d?.mayDayMinutes, 360)
    assert.equal(d?.holidayMinutes, 0)
  })
  it("absentes du détail un autre mois (le détail des anciennes périodes ne change pas)", () => {
    const d = computeHoursDetail(2026, 4, segments, weekly, TZ).get("e1")
    assert.equal(d && "mayDayMinutes" in d, false)
  })
  it("pas d'élément d'export à part : la liste fermée des éléments ne change pas", () => {
    assert.equal(PAYROLL_ELEMENTS.length, 15)
    const d = computeHoursDetail(2026, 5, segments, weekly, TZ).get("e1")
    const values = elementValues({ hours: d, absenceDays: { VACATION: 0, SICK: 0, UNPAID: 0, TRAINING: 0, OTHER: 0 } } as never)
    assert.ok(values.every((v) => (PAYROLL_ELEMENTS as readonly string[]).includes(v.element)))
  })
  it("la page de la période l'affiche sous les heures fériées, seulement s'il y en a", () => {
    const page = readFileSync("src/app/(dashboard)/pre-paie/[periodId]/page.tsx", "utf8")
    assert.match(page, /\(l\.hours\?\.mayDayMinutes \?\? 0\) > 0 && <span[^>]*>1er mai : \{hoursDecimal\(l\.hours\?\.mayDayMinutes \?\? 0\)\}/)
  })
})
