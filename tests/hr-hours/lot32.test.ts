/**
 * Heures RH, lot 32 — notes de frais validées reprises dans la pré-paie : montant en centimes, libellé avec référence,
 * jamais deux fois, bouton du responsable sous le drapeau des heures RH. Tests purs et de câblage.
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import { expenseCents, expenseLabel, importedMessage, importedRefs, planExpenseImport } from "@/lib/payroll-prep/expense-import.core"

const read = (p: string) => readFileSync(p, "utf8")
const day = (s: string) => new Date(`${s}T00:00:00Z`)

describe("règles de reprise", () => {
  it("montant : centimes arrondis, positif, au plus 10 000 000 €", () => {
    assert.equal(expenseCents(12.5), BigInt(1250))
    assert.equal(expenseCents(0.1 + 0.2), BigInt(30))
    for (const bad of [0, -3, Number.NaN, Number.POSITIVE_INFINITY, 10_000_000.01, 0.004]) assert.equal(expenseCents(bad), null, String(bad))
  })
  it("libellé : nature, jour et référence relue ensuite", () => {
    const l = expenseLabel({ id: "cmx7abc", date: day("2026-12-03"), category: "REPAS" })
    assert.equal(l, "Note de frais · Repas · 03/12 · réf. cmx7abc")
    assert.deepEqual([...importedRefs([l, "Prime de fin d'année", "réf. faux au milieu · x"])], ["cmx7abc"])
  })
  it("plan : saute les notes déjà reprises, met de côté les montants invalides", () => {
    const p = planExpenseImport([
      { id: "a", employeeId: "e1", date: day("2026-12-01"), category: "TRANSPORT", amount: 10 },
      { id: "b", employeeId: "e1", date: day("2026-12-02"), category: "OTHER", amount: 5.55 },
      { id: "c", employeeId: "e2", date: day("2026-12-02"), category: "OTHER", amount: -1 },
    ], new Set(["a"]))
    assert.deepEqual(p.rows.map((r) => r.reportId), ["b"])
    assert.equal(p.totalCents, BigInt(555))
    assert.equal(p.invalid, 1)
    assert.match(importedMessage(2, 0), /^2 notes de frais reprises/)
    assert.match(importedMessage(0, 1), /^Aucune note de frais à reprendre/)
  })
})

describe("câblage", () => {
  it("service : notes validées du mois, salariés actifs de la société, verrou de la période ouverte", () => {
    const s = read("src/lib/payroll-prep/prepay.service.ts")
    assert.match(s, /where: \{ companyId, status: "APPROVED", date: \{ gte: start, lt: end \}, employee: \{ companyId, active: true \} \}/)
    const fn = s.slice(s.indexOf("export async function importExpenseReports"), s.indexOf("export async function importExpenseReports") + 1200)
    assert.match(fn, /const p = await lockOpen\(tx, ctx, periodId\)\n\s*const plan = await expenseCandidates\(tx, ctx\.companyId, p\)/)
    assert.match(fn, /await touchPeriod\(tx, ctx, p\.id\)/)
    assert.match(fn, /audit\(tx, ctx, "UPDATED", p\.id, AUDIT_EXPENSES_IMPORTED\)/)
  })
  it("action et page : drapeau des heures RH, période ouverte, bouton explicite", () => {
    const a = read("src/lib/actions/payroll-prep.actions.ts")
    assert.match(a, /export async function importExpenseReportsAction[\s\S]{0,200}if \(!isHrPayrollEnabled\(\)\) return/)
    const page = read("src/app/(dashboard)/pre-paie/[periodId]/page.tsx")
    assert.match(page, /const expenses = payroll && open \? await previewExpenseImport\(prisma, ctx\.companyId, v\.period\) : null/)
    assert.match(page, /action=\{importExpenseReportsAction\}/)
  })
})
