import { test } from "node:test"
import assert from "node:assert/strict"
import { euroAmount, housingCostCsv } from "../../src/lib/housing/housing-cost-csv"

test("montant en euros : virgule décimale, sans espace de milliers", () => {
  assert.equal(euroAmount(0), "0,00")
  assert.equal(euroAmount(5), "0,05")
  assert.equal(euroAmount(176995), "1769,95")
})

test("export du coût par chantier : en-têtes, lignes, total et séjours sans prix", () => {
  const csv = housingCostCsv({
    months: ["2026-11", "2026-12"],
    rows: [
      { worksiteId: "w1", name: "Chantier A; hall 2", cents: [36108, 0], totalCents: 36108 },
      { worksiteId: null, name: "=Nuits sans chantier prévu", cents: [103572, 12439], totalCents: 116011 },
    ],
    staysWithoutPrice: 3,
    unassigned: [],
  })
  assert.ok(csv.startsWith("﻿"))
  const lines = csv.slice(1).trimEnd().split("\r\n")
  assert.deepEqual(lines, [
    "Chantier;Novembre 2026 (€);Décembre 2026 (€);Total (€)",
    '"Chantier A; hall 2";361,08;0,00;361,08',
    "'=Nuits sans chantier prévu;1035,72;124,39;1160,11",
    "Total;1396,80;124,39;1521,19",
    "3 séjour(s) sans prix non compté(s)",
  ])
})
