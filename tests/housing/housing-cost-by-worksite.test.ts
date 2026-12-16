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
          { teamId: "t1", startDate: new Date("2026-11-29T00:00:00Z"), endDate: new Date("2026-12-02T00:00:00Z"), totalPriceCents: 30000, team: { name: "Équipe 1" } },
          { teamId: "t2", startDate: new Date("2026-12-05T00:00:00Z"), endDate: new Date("2026-12-07T00:00:00Z"), totalPriceCents: null, team: { name: "Équipe 2" } },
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
  const r = await loadHousingCostByWorksite(db as never, "co", new Date("2026-12-01T00:00:00Z"))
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
  assert.deepEqual(r.unassigned, [{ teamName: "Équipe 1", nights: 1, cents: 10000, first: "2026-12-01", last: "2026-12-01" }])
})

import { unassignedStayNights } from "../../src/lib/housing/housing-cost-by-worksite"

test("nuits sans chantier : détail par séjour, mois hors période ignorés, total égal à la ligne du tableau", () => {
  const input = {
    months: ["2026-11", "2026-12"],
    stays: [
      { teamId: "t1", start: "2026-10-30", end: "2026-11-03", totalPriceCents: 40001 },
      { teamId: "t2", start: "2026-12-10", end: "2026-12-12", totalPriceCents: 20000 },
    ],
    days: [
      { teamId: "t1", date: "2026-11-01", worksiteId: "w1" },
      { teamId: "t2", date: "2026-12-10", worksiteId: "w1" },
      { teamId: "t2", date: "2026-12-11", worksiteId: "w1" },
    ],
  }
  const detail = unassignedStayNights(input)
  // t1 : nuits du 30/10 (hors période), 31/10 (hors période), 01/11 (chantier), 02/11 (sans chantier).
  assert.deepEqual(detail, [{ index: 0, nights: 1, cents: 10000, first: "2026-11-02", last: "2026-11-02" }])
  const fromTable = [...allocateStayCosts(input).values()].reduce((sum, b) => sum + (b.get(NO_WORKSITE) ?? 0), 0)
  assert.equal(detail.reduce((sum, d) => sum + d.cents, 0), fromTable)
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

test("nuit d'arrivée la veille du chantier : comptée sur le chantier du lendemain, partout", async () => {
  const { nightWorksites } = await import("../../src/lib/housing/housing-cost-by-worksite")
  const { worksitesForStays } = await import("../../src/lib/housing/housing-list")
  // Arrivée le 7, chantier W les 8 et 9, départ le 10 ; puis une nuit isolée le 20 sans rien autour.
  const stays = [{ teamId: "t", start: "2026-12-07", end: "2026-12-10", totalPriceCents: 30000 }, { teamId: "t", start: "2026-12-20", end: "2026-12-21", totalPriceCents: 5000 }]
  const days = [day("t", "2026-12-08", "W"), day("t", "2026-12-09", "W")]
  const input = { months: ["2026-12"], stays, days }
  assert.equal(allocateStayCosts(input).get("2026-12")?.get("W"), 30000)
  assert.equal(allocateStayCosts(input).get("2026-12")?.get(NO_WORKSITE), 5000)
  assert.deepEqual(unassignedStayNights(input), [{ index: 1, nights: 1, cents: 5000, first: "2026-12-20", last: "2026-12-20" }])
  assert.deepEqual(worksiteStayCost({ worksiteId: "W", stays, days }), { cents: 30000, nights: 3, stays: 1, staysWithoutPrice: 0 })
  assert.deepEqual(nightWorksites(new Map([["t|2026-12-08", ["W"]], ["t|2026-12-07", ["X"]]]), "t", "2026-12-07"), ["X"], "le chantier du jour reste prioritaire")
  const card = worksitesForStays([{ id: "s", teamId: "t", start: "2026-12-07", end: "2026-12-10" }], days.map((d) => ({ ...d, worksiteName: "W" })))
  assert.deepEqual(card.get("s"), [{ id: "W", name: "W", nights: 3 }])
})
