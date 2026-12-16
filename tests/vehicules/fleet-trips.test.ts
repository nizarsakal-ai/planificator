import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { applyOdometer, fleetPeriod, legKey, planTrips, teamOnDay, tripKm, type TripDay, type TripPlace } from "@/lib/vehicules/fleet-trips-domain"

const depot: TripPlace = { key: "depot", point: { latitude: 48.86, longitude: 2.45 } }
const rouen: TripPlace = { key: "site:r", point: { latitude: 49.44, longitude: 1.1 } }
const nantes: TripPlace = { key: "site:n", point: { latitude: 47.21, longitude: -1.55 } }
const proche: TripPlace = { key: "site:p", point: { latitude: 48.8, longitude: 2.6 } }
const gite: TripPlace = { key: "stay:g", point: { latitude: 49.43, longitude: 1.08 } }
const sites = new Map([["r", rouen], ["n", nantes], ["p", proche]])
const path = (d: TripDay) => `${d.day.slice(8)} ${d.worksiteId} ${d.legs.map((l) => `${l.from.key}>${l.to.key}`).join(" ")}`.trim()
const plan = (days: [string, string][], stays: { start: string; end: string }[] = []) =>
  planTrips({ days: days.map(([d, worksiteId]) => ({ day: `2026-12-${d}`, worksiteId })), stays: stays.map((s) => ({ start: `2026-12-${s.start}`, end: `2026-12-${s.end}`, place: gite })), sites, depot, from: "2026-12-01", to: "2026-12-31" }).map(path)

describe("trajets déduits du planning", () => {
  it("chantier proche : aller-retour chaque jour", () => {
    assert.deepEqual(plan([["14", "p"], ["15", "p"]]), ["14 p depot>site:p site:p>depot", "15 p depot>site:p site:p>depot"])
  })
  it("chantier loin sans logement connu : l'équipe dort sur place, un seul aller-retour", () => {
    assert.deepEqual(plan([["14", "n"], ["15", "n"], ["16", "n"]]), ["14 n depot>site:n", "15 n", "16 n site:n>depot"])
  })
  it("logement réservé : trajets matin et soir, retour au dépôt le dernier jour", () => {
    assert.deepEqual(plan([["15", "r"], ["16", "r"], ["17", "r"]], [{ start: "15", end: "17" }]),
      ["15 r depot>site:r site:r>stay:g", "16 r stay:g>site:r site:r>stay:g", "17 r stay:g>site:r site:r>depot"])
  })
  it("deux chantiers enchaînés, arrivée la veille et week-end sur place : comptés sur le bon chantier", () => {
    assert.deepEqual(plan([["16", "n"], ["18", "r"], ["21", "r"]], [{ start: "16", end: "21" }]),
      ["16 n depot>site:n site:n>stay:g", "18 r stay:g>site:r site:r>stay:g", "21 r stay:g>site:r site:r>depot"])
    assert.deepEqual(plan([["17", "r"]], [{ start: "16", end: "18" }]), ["16 r depot>stay:g", "17 r stay:g>site:r site:r>stay:g", "18 r stay:g>depot"])
  })
  it("chantier sans position : aucun trajet inventé", () => {
    assert.deepEqual(plan([["14", "inconnu"]]), [])
  })
  it("camion changé d'équipe : la nouvelle équipe compte dès le jour du changement", () => {
    const at = new Date("2026-12-10T10:00:00Z")
    const periods = [{ teamId: "a", startedAt: new Date("2026-11-01T00:00:00Z"), endedAt: at }, { teamId: "b", startedAt: at, endedAt: null }]
    assert.deepEqual(["2026-10-01", "2026-12-09", "2026-12-10", "2026-12-11"].map((d) => teamOnDay(periods, d)), [null, "a", "b", "b"])
  })
})

describe("kilomètres et compteur", () => {
  const days = ["14", "15", "16"].map((d) => ({ day: `2026-12-${d}`, worksiteId: "r", works: true, km: 100, approximate: false }))
  it("somme des trajets, distance manquante signalée", () => {
    const leg = { from: depot, to: rouen }
    assert.equal(legKey(leg), legKey({ from: rouen, to: depot }))
    const d: TripDay = { day: "2026-12-14", worksiteId: "r", works: true, legs: [leg, { from: rouen, to: gite }] }
    assert.deepEqual(tripKm([d], new Map([[legKey(leg), { km: 120, source: "ROUTE" as const }]])).map((x) => [x.km, x.approximate]), [[120, true]])
  })
  it("recale entre deux relevés, sans toucher aux autres jours", () => {
    const r = applyOdometer(days, [{ day: "2026-12-13", km: 1000 }, { day: "2026-12-15", km: 1240 }])
    assert.deepEqual(r.days.map((d) => Math.round(d.km)), [120, 120, 100])
    assert.equal(r.suspicious, null)
  })
  it("écart impossible : ignoré et signalé ; petit trajet ou relevé unique : rien ne change", () => {
    const r = applyOdometer(days, [{ day: "2026-12-13", km: 1000 }, { day: "2026-12-16", km: 9000 }])
    assert.deepEqual(r.days.map((d) => d.km), [100, 100, 100]); assert.equal(r.suspicious?.km, 9000)
    assert.equal(applyOdometer(days, [{ day: "2026-12-13", km: 1000 }, { day: "2026-12-14", km: 5000 }]).suspicious, null)
    assert.equal(applyOdometer(days, [{ day: "2026-12-14", km: 5000 }]).measured.size, 0)
  })
  it("périodes : lundi à dimanche, mois civil, passage d'année", () => {
    assert.deepEqual(fleetPeriod(undefined, "2026-12-16"), { key: "semaine", from: "2026-12-14", to: "2026-12-20" })
    assert.deepEqual(fleetPeriod("semaine", "2026-12-20"), { key: "semaine", from: "2026-12-14", to: "2026-12-20" })
    assert.deepEqual(fleetPeriod("mois", "2026-12-16"), { key: "mois", from: "2026-12-01", to: "2026-12-31" })
    assert.deepEqual(fleetPeriod("mois-dernier", "2026-01-31"), { key: "mois-dernier", from: "2025-12-01", to: "2025-12-31" })
  })
})
