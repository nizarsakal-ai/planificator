import { test } from "node:test"
import assert from "node:assert/strict"
import { NO_WORKSITE, allocateStayCosts, loadHousingCostByWorksite } from "../../src/lib/housing/housing-cost-by-worksite"

const months = ["2026-11", "2026-12"]
const day = (teamId: string, date: string, worksiteId: string) => ({ teamId, date, worksiteId })

test("chaque nuit va au chantier du jour, sans perte d'arrondi", () => {
  // 3 nuits pour 100,00 € : 33,34 + 33,33 + 33,33.
  const r = allocateStayCosts({
    months,
    stays: [{ teamId: "t", start: "2026-12-01", end: "2026-12-04", totalPriceCents: 10000 }],
    days: [day("t", "2026-12-01", "A"), day("t", "2026-12-02", "A"), day("t", "2026-12-03", "B"), day("t", "2026-12-04", "C")],
  })
  assert.equal(r.get("2026-12")!.get("A"), 6667)
  assert.equal(r.get("2026-12")!.get("B"), 3333)
  assert.equal(r.get("2026-12")!.has("C"), false) // jour du départ : pas de nuit
})

test("deux chantiers le même jour : nuit partagée ; jour sans chantier : à part", () => {
  const r = allocateStayCosts({
    months,
    stays: [{ teamId: "t", start: "2026-12-10", end: "2026-12-12", totalPriceCents: 9001 }],
    days: [day("t", "2026-12-10", "A"), day("t", "2026-12-10", "B"), day("x", "2026-12-11", "A")],
  })
  const dec = r.get("2026-12")!
  assert.equal(dec.get("A")! + dec.get("B")!, 4501)
  assert.equal(dec.get(NO_WORKSITE), 4500)
})

test("séjour à cheval sur deux mois ; nuits hors période ignorées", () => {
  const r = allocateStayCosts({
    months,
    stays: [{ teamId: "t", start: "2026-10-30", end: "2026-11-02", totalPriceCents: 300 }],
    days: [day("t", "2026-10-30", "A"), day("t", "2026-10-31", "A"), day("t", "2026-11-01", "A")],
  })
  assert.equal(r.get("2026-11")!.get("A"), 100)
  assert.equal(r.has("2026-10"), false)
})

test("loadHousingCostByWorksite : lignes triées, sans chantier en dernier, séjours sans prix comptés", async () => {
  const db = {
    accommodation: {
      async findMany() {
        return [
          { teamId: "t1", startDate: new Date("2026-11-29T00:00:00Z"), endDate: new Date("2026-12-02T00:00:00Z"), totalPriceCents: 30000 },
          { teamId: "t2", startDate: new Date("2026-12-05T00:00:00Z"), endDate: new Date("2026-12-07T00:00:00Z"), totalPriceCents: null },
        ]
      },
    },
    assignment: {
      async findMany() {
        return [
          { teamId: "t1", date: new Date("2026-11-29T00:00:00Z"), worksiteId: "w1" },
          { teamId: "t1", date: new Date("2026-11-30T00:00:00Z"), worksiteId: "w2" },
        ]
      },
    },
    worksite: {
      async findMany() {
        return [{ id: "w1", name: "Chantier Un" }, { id: "w2", name: "Chantier Deux" }]
      },
    },
  }
  const r = await loadHousingCostByWorksite(db as never, "co", new Date(2026, 11, 13))
  assert.deepEqual(r.months, ["2026-11", "2026-12"])
  assert.equal(r.staysWithoutPrice, 1)
  assert.deepEqual(
    r.rows.map((x) => [x.name, x.cents]),
    [
      ["Chantier Un", [10000, 0]],
      ["Chantier Deux", [10000, 0]],
      ["Nuits sans chantier prévu", [0, 10000]],
    ],
  )
})

import { worksiteStayCost } from "../../src/lib/housing/housing-cost-by-worksite"

test("fiche chantier : part du chantier, nuits partagées, séjours sans prix signalés", () => {
  const r = worksiteStayCost({
    worksiteId: "A",
    stays: [
      // 4 nuits à 400,00 € : 2 nuits sur A, 1 partagée A/B, 1 sur B.
      { teamId: "t", start: "2026-12-01", end: "2026-12-05", totalPriceCents: 40000 },
      // Sans prix, 1 nuit sur A.
      { teamId: "u", start: "2026-12-02", end: "2026-12-03", totalPriceCents: null },
      // Aucune nuit sur A : ignoré.
      { teamId: "t", start: "2026-12-10", end: "2026-12-11", totalPriceCents: 9900 },
    ],
    days: [
      day("t", "2026-12-01", "A"), day("t", "2026-12-02", "A"),
      day("t", "2026-12-03", "A"), day("t", "2026-12-03", "B"),
      day("t", "2026-12-04", "B"), day("u", "2026-12-02", "A"), day("t", "2026-12-10", "B"),
    ],
  })
  assert.deepEqual(r, { cents: 25000, nights: 4, stays: 2, staysWithoutPrice: 1 })
})
