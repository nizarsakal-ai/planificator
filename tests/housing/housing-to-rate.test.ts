import { test } from "node:test"
import assert from "node:assert/strict"
import { parseRating, placesToRate, type StayForRating } from "../../src/lib/housing/housing-to-rate"

const today = new Date("2026-06-30T00:00:00Z")
const place = (id: string, rating: number | null = null) => ({ id, name: `Lieu ${id}`, address: `${id} rue A`, city: "Ville", rating })
const stay = (end: string, p: StayForRating["housingPlace"], status = "COMPLETED", team = "Équipe 1"): StayForRating =>
  ({ endDate: new Date(`${end}T00:00:00Z`), status, team: { name: team }, housingPlace: p })

test("logements à noter : séjours terminés récemment, lieux sans note, le plus récent d'abord", () => {
  const res = placesToRate([
    stay("2026-06-20", place("a")),
    stay("2026-06-25", place("a"), "ACTIVE", "Équipe 2"),
    stay("2026-06-28", place("b")),
    stay("2026-06-10", place("c", 4)),           // déjà noté
    stay("2026-07-05", place("d")),              // pas encore terminé
    stay("2026-03-01", place("e")),              // trop ancien
    stay("2026-06-15", place("f"), "CANCELLED"), // annulé
    stay("2026-06-15", null),                    // hors carnet
  ], today)
  assert.deepEqual(res.map((r) => r.id), ["b", "a"])
  assert.equal(res[1].lastTeam, "Équipe 2")
  assert.equal(res[1].lastEnd, "2026-06-25")
  assert.equal(res[0].label, "Lieu b")
})

test("logements à noter : nom vide remplacé par l'adresse, liste limitée", () => {
  const stays = Array.from({ length: 8 }, (_, i) => stay(`2026-06-${String(10 + i).padStart(2, "0")}`, { ...place(`p${i}`), name: "  " }))
  const res = placesToRate(stays, today)
  assert.equal(res.length, 5)
  assert.equal(res[0].label, "p7 rue A")
})

test("note : entier de 1 à 5 seulement", () => {
  assert.equal(parseRating(3), 3)
  assert.equal(parseRating("5"), 5)
  for (const v of [0, 6, 2.5, "x", null, undefined]) assert.equal(parseRating(v), null)
})
