import assert from "node:assert/strict"
import { test } from "node:test"
import { recognize } from "../../src/lib/hr-documents/recognition/engine"

const employees = [{ id: "m", firstName: "Marie", lastName: "Martin" }, { id: "t", firstName: "Thomas", lastName: "Bernard" }, { id: "x", firstName: "Paul", lastName: "Martin" }]
const page = (who: string) => `BULLETIN DE PAIE\nPeriode du 01/11/2026 au 30/11/2026\nSalarie : ${who}\nNet a payer : 1 800,00 EUR`

test("bulletin de paie : salarié trouvé par son nom ET son prénom dans le texte, mois lu", () => {
  const r = recognize({ text: page("MARTIN Marie"), fileName: "bulletin-page-1.pdf", employees })
  assert.equal(r.category?.value, "PAYSLIP")
  assert.equal(r.period?.value, "2026-11")
  assert.equal(r.proposedEmployeeId, "m")
})
test("bulletin de paie : nom de famille seul ou deux salariés possibles → aucun salarié proposé", () => {
  assert.equal(recognize({ text: page("MARTIN"), fileName: "p.pdf", employees }).proposedEmployeeId, null)
  assert.equal(recognize({ text: page("MARTIN Marie et MARTIN Paul"), fileName: "p.pdf", employees }).proposedEmployeeId, null)
})
test("autre pièce sans identité lue : le texte seul ne désigne personne", () => {
  assert.equal(recognize({ text: "ATTESTATION\nMARTIN Marie", fileName: "scan.pdf", employees }).proposedEmployeeId, null)
})
