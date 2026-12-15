import { test } from "node:test"
import assert from "node:assert/strict"
import { businessDay } from "../../src/lib/time/business-day"
import { groupStaysForList, stayDisplayStatus } from "../../src/lib/housing/housing-list"

const d = (iso: string) => new Date(`${iso}T00:00:00Z`)
const stay = (id: string, start: string, end: string, statusDisplay: string) => ({
  id,
  startDate: d(start),
  endDate: d(end),
  statusDisplay,
})

test("liste des logements : en cours, à venir puis terminés du plus récent au plus ancien", () => {
  const grouped = groupStaysForList([
    stay("vieux", "2026-10-01", "2026-10-05", "COMPLETED"),
    stay("loin", "2027-01-10", "2027-01-15", "UPCOMING"),
    stay("annule", "2026-11-20", "2026-11-22", "CANCELLED"),
    stay("encours", "2026-12-10", "2026-12-16", "ACTIVE"),
    stay("proche", "2026-12-20", "2026-12-23", "UPCOMING"),
    stay("recent", "2026-12-01", "2026-12-08", "COMPLETED"),
  ])
  assert.deepEqual(grouped.active.map((s) => s.id), ["encours"])
  assert.deepEqual(grouped.upcoming.map((s) => s.id), ["proche", "loin"])
  assert.deepEqual(grouped.past.map((s) => s.id), ["recent", "annule", "vieux"])
})

test("liste des logements : aucun séjour, trois blocs vides", () => {
  assert.deepEqual(groupStaysForList([]), { active: [], upcoming: [], past: [] })
})

import { worksitesForStays } from "../../src/lib/housing/housing-list"

test("chantiers d'un séjour : nuit par nuit, triés par nombre de nuits, vide si aucun chantier", () => {
  const map = worksitesForStays(
    [
      { id: "s1", teamId: "t1", start: "2026-12-07", end: "2026-12-10" },
      { id: "s2", teamId: "t2", start: "2026-11-18", end: "2026-11-20" },
    ],
    [
      { teamId: "t1", date: "2026-12-07", worksiteId: "b", worksiteName: "Beta" },
      { teamId: "t1", date: "2026-12-08", worksiteId: "a", worksiteName: "Alpha" },
      { teamId: "t1", date: "2026-12-09", worksiteId: "a", worksiteName: "Alpha" },
      // Jour de départ : pas une nuit du séjour.
      { teamId: "t1", date: "2026-12-10", worksiteId: "c", worksiteName: "Gamma" },
      // Autre équipe, même dates : ignoré.
      { teamId: "t3", date: "2026-12-08", worksiteId: "d", worksiteName: "Delta" },
    ],
  )
  assert.deepEqual(map.get("s1"), [
    { id: "a", name: "Alpha", nights: 2 },
    { id: "b", name: "Beta", nights: 1 },
  ])
  assert.deepEqual(map.get("s2"), [])
})

test("séjours et jour de Paris au changement de mois, l’été, l’hiver et aux changements d’heure", () => {
  for (const [arrival, midnight, following] of [
    ["2026-01-01", "2025-12-31T23:00Z", "2026-01-01T23:00Z"],
    ["2026-08-15", "2026-08-14T22:00Z", "2026-08-15T22:00Z"],
    ["2026-03-29", "2026-03-28T23:00Z", "2026-03-29T22:00Z"],
    ["2026-10-25", "2026-10-24T22:00Z", "2026-10-25T23:00Z"],
  ]) {
    const current = { startDate: d(arrival), endDate: d(arrival), status: "UPCOMING" as const }
    const display = (instant: number) => stayDisplayStatus(current, businessDay(new Date(instant)))
    assert.equal(display(Date.parse(midnight) - 1), "UPCOMING")
    assert.equal(display(Date.parse(midnight)), "ACTIVE")
    assert.equal(display(Date.parse(following) - 1), "ACTIVE")
    assert.equal(display(Date.parse(following)), "COMPLETED")
  }
})
