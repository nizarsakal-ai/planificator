/**
 * Heures RH, lot 51 — repos compensateurs pris dans l'année, déduits du repos dû dans le détail de la pré-paie.
 * Tests de câblage (le calcul est testé au lot 50).
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

const svc = readFileSync("src/lib/payroll-prep/prepay.service.ts", "utf8")
const page = readFileSync("src/app/(dashboard)/pre-paie/[periodId]/page.tsx", "utf8")

describe("pré-paie : repos pris et reste", () => {
  it("seulement pour les salariés qui doivent du repos", () => {
    assert.match(svc, /const owing = \[\.\.\.details\]\.filter\(\(\[, d\]\) => \(d\.mandatoryRestMinutes \?\? 0\) > 0\)/)
    assert.match(svc, /if \(owing\.length > 0\) \{/)
  })
  it("repos compensateurs validés du 1er janvier au dernier jour du mois", () => {
    assert.match(svc, /type: "COMP_REST", status: "APPROVED", startDate: \{ lte: lastDay \}, endDate: \{ gte: parseDay\(`\$\{period\.year\}-01-01`\) as Date \}/)
    assert.match(svc, /const taken = compRestTakenMinutes\(rests, contracts, lastDay\)/)
  })
  it("page : « pris … · reste … » sous le repos dû", () => {
    assert.match(page, /pris \{hoursDecimal\(l\.hours\.restTakenMinutes\)\} · reste \{hoursDecimal\(remainingRestMinutes\(l\.hours\.mandatoryRestMinutes \?\? 0, l\.hours\.restTakenMinutes\)\)\}/)
  })
})
