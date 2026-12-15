/**
 * Heures RH, lot 45 — heures pointées un dimanche dans le détail de la pré-paie (majoration selon la convention ou le
 * contrat). Pas d'élément d'export à part (il faudrait une migration). Tests purs et de câblage.
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import { computeHoursDetail, PAYROLL_ELEMENTS } from "@/lib/payroll-prep/payroll-detail.core"
import { parseDay } from "@/lib/hr-hours/hr-hours.core"

const TZ = "Europe/Paris"
const seg = (day: string, from: string, to: string) => ({ employeeId: "e1", day, startAt: new Date(`${from}Z`), endAt: new Date(`${to}Z`) })
const weekly = [{ employeeId: "e1", startDate: parseDay("2026-01-01") as Date, endDate: null, weeklyMinutes: 2100 }]
// Décembre 2026 : dimanches 13 et 20.
const segments = [
  seg("2026-12-12", "2026-12-12T08:00:00", "2026-12-12T12:00:00"),
  seg("2026-12-13", "2026-12-13T08:00:00", "2026-12-13T13:00:00"), // 5 h
  seg("2026-12-20", "2026-12-20T22:00:00", "2026-12-21T01:00:00"), // commence dimanche : la part avant minuit seulement (lot 60)
  seg("2026-12-21", "2026-12-21T08:00:00", "2026-12-21T12:00:00"),
]

describe("pré-paie : heures du dimanche", () => {
  it("comptées à l'heure près sur le dimanche (lot 60)", () => {
    assert.equal(computeHoursDetail(2026, 12, segments, weekly, TZ).get("e1")?.sundayMinutes, 360)
  })
  it("absentes du détail quand il n'y en a pas (anciennes périodes inchangées)", () => {
    const d = computeHoursDetail(2026, 12, [segments[0], segments[3]], weekly, TZ).get("e1")
    assert.equal(d && "sundayMinutes" in d, false)
  })
  it("pas d'élément d'export à part", () => assert.equal((PAYROLL_ELEMENTS as readonly string[]).includes("SUNDAY_HOURS"), false))
  it("la page de la période l'affiche sous les heures de nuit, seulement s'il y en a", () => {
    const page = readFileSync("src/app/(dashboard)/pre-paie/[periodId]/page.tsx", "utf8")
    assert.match(page, /\(l\.hours\?\.sundayMinutes \?\? 0\) > 0 && <span[^>]*>Dimanche : \{hoursDecimal\(l\.hours\?\.sundayMinutes \?\? 0\)\}/)
  })
})
