import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { recordScanDeposit, todayInputDate, SCAN_SESSION_MAX } from "../../src/lib/supplier-intake/scan-session"

test("le dernier dépôt passe en tête, avec fournisseur et numéro", () => {
  const list = recordScanDeposit([{ id: "a", label: "LECLERC — 12" }], "b", " AUCHAN BAGNOLET ", "109")
  assert.deepEqual(list, [{ id: "b", label: "AUCHAN BAGNOLET — 109" }, { id: "a", label: "LECLERC — 12" }])
})

test("un même dépôt n'apparaît qu'une fois et la liste reste bornée", () => {
  let list = recordScanDeposit([], "a", "A", "1")
  list = recordScanDeposit(list, "a", "A", "1")
  assert.equal(list.length, 1)
  for (let i = 0; i < SCAN_SESSION_MAX + 5; i++) list = recordScanDeposit(list, `id${i}`, "F", String(i))
  assert.equal(list.length, SCAN_SESSION_MAX)
  assert.equal(list[0].id, `id${SCAN_SESSION_MAX + 4}`)
})

test("libellé de repli si fournisseur et numéro sont vides", () => {
  assert.equal(recordScanDeposit([], "a", " ", "")[0].label, "Facture")
})

test("date du jour au format des champs date, en heure locale", () => {
  assert.equal(todayInputDate(new Date(2026, 11, 3, 23, 30)), "2026-12-03")
  assert.equal(todayInputDate(new Date(2026, 0, 5, 0, 10)), "2026-01-05")
})

test("le dépôt reste sur la page après soumission ; la comptabilité garde sa redirection", () => {
  const src = readFileSync(new URL("../../src/components/comptabilite/SupplierInvoiceForm.tsx", import.meta.url), "utf8")
  assert.match(src, /if \(intake\) \{[^}]*recordScanDeposit/)
  assert.match(src, /else router\.push\(`\$\{basePath\}\/\$\{r\.id\}`\)/)
  assert.match(src, /Scanner un autre document/)
})
