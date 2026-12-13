import { test } from "node:test"
import assert from "node:assert/strict"
import { findStaysToCheck, type CheckStay, type CheckWorkDay } from "../../src/lib/housing/housing-stay-check"

// Rouen et Le Grand-Quevilly (~5 km), Nantes (~240 km de Rouen).
const ROUEN = { latitude: 49.4431, longitude: 1.0993 }
const QUEVILLY = { latitude: 49.4053, longitude: 1.0426 }
const NANTES = { latitude: 47.2184, longitude: -1.5536 }

function stay(over: Partial<CheckStay> = {}): CheckStay {
  return {
    id: "s1",
    teamId: "t1",
    start: "2026-12-15",
    end: "2026-12-18",
    label: "Rouen",
    position: ROUEN,
    freeCancellationUntil: null,
    ...over,
  }
}

const work = (date: string, position: CheckWorkDay["position"], teamId = "t1"): CheckWorkDay => ({
  teamId,
  date,
  worksiteName: "Chantier",
  position,
})

const window = { from: "2026-12-13", to: "2026-12-26" }

test("chantier proche du logement : rien à signaler", () => {
  const r = findStaysToCheck({ ...window, stays: [stay()], days: [work("2026-12-15", QUEVILLY)] })
  assert.deepEqual(r, [])
})

test("aucun chantier de l'équipe pendant les nuits : à vérifier", () => {
  const r = findStaysToCheck({
    ...window,
    stays: [stay({ freeCancellationUntil: "2026-12-14" })],
    // Le jour du départ ne compte pas, ni le chantier d'une autre équipe.
    days: [work("2026-12-18", QUEVILLY), work("2026-12-16", QUEVILLY, "t2")],
  })
  assert.equal(r.length, 1)
  assert.equal(r[0].reason, "no-work")
  assert.equal(r[0].nights, 3)
  assert.equal(r[0].freeCancellationUntil, "2026-12-14")
})

test("seulement des chantiers loin du logement : à vérifier, avec le plus proche", () => {
  const r = findStaysToCheck({ ...window, stays: [stay()], days: [work("2026-12-16", NANTES)] })
  assert.equal(r.length, 1)
  assert.equal(r[0].reason, "far")
  assert.ok(r[0].nearestWorksite!.distanceKm > 200)
})

test("dans le doute, rien : logement ou chantier non situé", () => {
  assert.deepEqual(findStaysToCheck({ ...window, stays: [stay({ position: null })], days: [work("2026-12-16", NANTES)] }), [])
  assert.deepEqual(
    findStaysToCheck({ ...window, stays: [stay()], days: [work("2026-12-15", NANTES), work("2026-12-16", null)] }),
    [],
  )
})

test("séjour hors fenêtre ou déjà fini : ignoré ; date limite passée : non affichée", () => {
  assert.deepEqual(findStaysToCheck({ ...window, stays: [stay({ start: "2026-12-27", end: "2026-12-30" })], days: [] }), [])
  assert.deepEqual(findStaysToCheck({ ...window, stays: [stay({ start: "2026-12-10", end: "2026-12-13" })], days: [] }), [])
  const r = findStaysToCheck({
    ...window,
    stays: [stay({ start: "2026-12-11", end: "2026-12-15", freeCancellationUntil: "2026-12-10" })],
    days: [],
  })
  assert.equal(r.length, 1)
  assert.equal(r[0].nights, 2)
  assert.equal(r[0].freeCancellationUntil, null)
})
