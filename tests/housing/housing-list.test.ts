import { test } from "node:test"
import assert from "node:assert/strict"
import { groupStaysForList } from "../../src/lib/housing/housing-list"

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
