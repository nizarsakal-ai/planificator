/**
 * Heures RH, lot 49 — repos obligatoire dû au-delà du contingent annuel dans le détail de la pré-paie (heures pointées).
 * Tests de câblage (le calcul est testé au lot 48).
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import { mandatoryRestMinutes } from "@/lib/hr-hours/hr-hours.core"

const svc = readFileSync("src/lib/payroll-prep/prepay.service.ts", "utf8")
const page = readFileSync("src/app/(dashboard)/pre-paie/[periodId]/page.tsx", "utf8")

describe("pré-paie : repos obligatoire dû", () => {
  it("effectif compté seulement s'il y a des heures supplémentaires dans l'année", () => {
    assert.match(svc, /const headcount = year\.size > 0 \? await db\.employee\.count\(\{ where: \{ companyId, active: true \} \}\) : 0/)
  })
  it("ajouté au détail seulement s'il y en a", () => {
    assert.match(svc, /const rest = mandatoryRestMinutes\(minutes, headcount(?:, quota)?\)/)
    assert.match(svc, /\.\.\.\(rest > 0 \? \{ mandatoryRestMinutes: rest \} : \{\}\)/)
  })
  it("même règle que le rapport (705 h pointées, 4 salariés : 242 h 30)", () => {
    assert.equal(mandatoryRestMinutes(705 * 60, 4), (705 - 220) * 30)
  })
  it("page : « Repos dû » sous le cumul de l'année", () => {
    assert.match(page, /\(l\.hours\?\.mandatoryRestMinutes \?\? 0\) > 0 && <span[^>]*>Repos dû : \{hoursDecimal\(l\.hours\?\.mandatoryRestMinutes \?\? 0\)\}/)
  })
})
