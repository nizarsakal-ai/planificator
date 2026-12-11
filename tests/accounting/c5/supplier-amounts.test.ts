import { test } from "node:test"
import assert from "node:assert/strict"
import { supplierAmountsCoherent, supplierExpenseCents } from "@/lib/accounting/c5/supplier-amounts"

const c = (n: number) => BigInt(n)

test("ticket imprimé HT 48,71 + TVA 4,78 ≠ TTC 53,50 (1 c d'écart) : accepté tel quel", () => {
  assert.equal(supplierAmountsCoherent(c(4871), c(478), c(5350)), true)
})

test("écart d'arrondi toléré jusqu'à 2 centimes dans les deux sens, refusé au-delà", () => {
  assert.equal(supplierAmountsCoherent(c(10000), c(2000), c(12000)), true)
  assert.equal(supplierAmountsCoherent(c(10000), c(2000), c(12002)), true)
  assert.equal(supplierAmountsCoherent(c(10000), c(2000), c(11998)), true)
  assert.equal(supplierAmountsCoherent(c(10000), c(2000), c(12003)), false)
  assert.equal(supplierAmountsCoherent(c(10000), c(2000), c(11997)), false)
})

test("montants négatifs, TTC nul ou TVA supérieure au TTC : refusés", () => {
  assert.equal(supplierAmountsCoherent(c(-1), c(1), c(1)), false)
  assert.equal(supplierAmountsCoherent(c(1), c(-1), c(1)), false)
  assert.equal(supplierAmountsCoherent(c(0), c(0), c(0)), false)
  assert.equal(supplierAmountsCoherent(c(0), c(2), c(1)), false)
})

test("charge comptabilisée = TTC − TVA : écriture équilibrée, TTC et TVA de la pièce inchangés", () => {
  const expense = supplierExpenseCents(c(478), c(5350))
  assert.equal(expense, c(4872))
  assert.equal(expense + c(478), c(5350))
  assert.equal(supplierExpenseCents(c(2000), c(12000)), c(10000)) // sans écart : exactement le HT
})
