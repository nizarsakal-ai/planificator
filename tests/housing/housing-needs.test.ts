import { test } from "node:test"
import assert from "node:assert/strict"
import { buildHousingTimeline, findHousingNeeds, loadHousingNeeds } from "../../src/lib/housing/housing-needs"

const montreuil = { latitude: 48.863728, longitude: 2.449364 }
const lyon = { latitude: 45.764, longitude: 4.8357 }
const creteil = { latitude: 48.7904, longitude: 2.4556 }
const nantes = { latitude: 47.2184, longitude: -1.5536 }

test("jours loin sans séjour : regroupés en un besoin par équipe et chantier", () => {
  const needs = findHousingNeeds({
    depot: montreuil,
    days: ["2026-12-15", "2026-12-16", "2026-12-17"].map((date) => ({ teamId: "t1", date, worksiteId: "lyon", position: lyon })),
    stays: [],
  })
  assert.equal(needs.length, 1)
  assert.equal(needs[0].from, "2026-12-15")
  assert.equal(needs[0].to, "2026-12-17")
  assert.equal(needs[0].days, 3)
  assert.ok(needs[0].distanceKm > 380 && needs[0].distanceKm < 420, `distance ${needs[0].distanceKm}`)
})

test("chantier proche du départ : aucun besoin", () => {
  const needs = findHousingNeeds({ depot: montreuil, days: [{ teamId: "t1", date: "2026-12-15", worksiteId: "c", position: creteil }], stays: [] })
  assert.deepEqual(needs, [])
})

test("séjour qui englobe les jours (arrivée et départ compris) : couvert", () => {
  const days = ["2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18"].map((date) => ({ teamId: "t1", date, worksiteId: "lyon", position: lyon }))
  const needs = findHousingNeeds({ depot: montreuil, days, stays: [{ teamId: "t1", start: "2026-12-15", end: "2026-12-17" }] })
  assert.equal(needs.length, 1)
  assert.equal(needs[0].from, "2026-12-18")
  assert.equal(needs[0].days, 1)
})

test("séjour d'une autre équipe : ne couvre pas", () => {
  const needs = findHousingNeeds({
    depot: montreuil,
    days: [{ teamId: "t1", date: "2026-12-15", worksiteId: "lyon", position: lyon }],
    stays: [{ teamId: "t2", start: "2026-12-14", end: "2026-12-16" }],
  })
  assert.equal(needs.length, 1)
})

test("jours non consécutifs ou chantier différent : besoins séparés ; position inconnue ignorée", () => {
  const needs = findHousingNeeds({
    depot: montreuil,
    days: [
      { teamId: "t1", date: "2026-12-15", worksiteId: "lyon", position: lyon },
      { teamId: "t1", date: "2026-12-17", worksiteId: "lyon", position: lyon },
      { teamId: "t1", date: "2026-12-18", worksiteId: "nantes", position: nantes },
      { teamId: "t1", date: "2026-12-19", worksiteId: "inconnu", position: null },
    ],
    stays: [],
  })
  assert.deepEqual(needs.map((n) => [n.worksiteId, n.from, n.to]), [
    ["lyon", "2026-12-15", "2026-12-15"],
    ["lyon", "2026-12-17", "2026-12-17"],
    ["nantes", "2026-12-18", "2026-12-18"],
  ])
})

test("deux chantiers le même jour : on garde le plus loin", () => {
  const needs = findHousingNeeds({
    depot: montreuil,
    days: [
      { teamId: "t1", date: "2026-12-15", worksiteId: "nantes", position: nantes },
      { teamId: "t1", date: "2026-12-15", worksiteId: "lyon", position: lyon },
    ],
    stays: [],
  })
  assert.equal(needs.length, 1)
  assert.equal(needs[0].worksiteId, "lyon")
})

test("lecture en base : besoin enrichi (équipe, personnes, carnet proche, lien Booking) et chantier situé au passage", async () => {
  const saved: unknown[] = []
  const db = {
    company: { findUnique: async () => ({ address: "Montreuil" }) },
    assignment: {
      findMany: async () => [
        { teamId: "t1", date: new Date("2026-12-15T00:00:00Z"), worksiteId: "w1" },
        { teamId: "t1", date: new Date("2026-12-16T00:00:00Z"), worksiteId: "w1" },
      ],
    },
    accommodation: { findMany: async () => [] },
    worksite: {
      findMany: async () => [{ id: "w1", name: "Salon Lyon", address: "Eurexpo, 69500 Bron", latitude: null, longitude: null }],
      updateMany: async (args: unknown) => { saved.push(args); return { count: 1 } },
    },
    team: { findMany: async () => [{ id: "t1", name: "BILEL A COMPO ", _count: { members: 3 } }] },
    housingPlace: {
      findMany: async () => [
        { id: "p1", name: "Hôtel Bron", city: "Bron", latitude: 45.74, longitude: 4.91, address: "3 avenue X", zipCode: "69500", hostName: "Accueil", hostPhone: "04 00 00 00 00", rating: null },
        { id: "p2", name: "Loin", city: "Paris", latitude: 48.85, longitude: 2.35 },
      ],
    },
  }
  const geocoder = { geocodeAddress: async (a: string) => (a === "Montreuil" ? montreuil : lyon) }
  const res = await loadHousingNeeds(db as never, "autre-societe", new Date("2026-12-11T00:00:00Z"), geocoder)
  assert.equal(res.timeline.dates[0], "2026-12-11")
  assert.equal(res.depotKnown, true)
  assert.equal(res.needs.length, 1)
  const n = res.needs[0]
  assert.equal(n.teamName, "BILEL A COMPO")
  assert.equal(n.people, 3)
  assert.equal(n.days, 2)
  assert.equal(n.nearestPlace?.id, "p1")
  assert.equal(n.nearbyPlaces, 1)
  const url = new URL(n.bookingUrl)
  assert.equal(url.searchParams.get("checkin"), "2026-12-15")
  assert.equal(url.searchParams.get("checkout"), "2026-12-17")
  assert.equal(url.searchParams.get("group_adults"), "3")
  assert.equal(url.searchParams.get("no_rooms"), "2")
  assert.equal(saved.length, 1)
})

test("lecture en base : point de départ inconnu → aucune alerte, frise quand même", async () => {
  const db = {
    company: { findUnique: async () => ({ address: null }) },
    assignment: { findMany: async () => [] },
    accommodation: {
      findMany: async () => [{ teamId: "t1", startDate: new Date("2026-12-12T00:00:00Z"), endDate: new Date("2026-12-13T00:00:00Z"), city: "Bron", address: "1 rue A", housingPlace: null }],
    },
    team: { findMany: async () => [{ id: "t1", name: "Équipe 1", _count: { members: 2 } }] },
  }
  const res = await loadHousingNeeds(db as never, "autre-societe", new Date("2026-12-11T00:00:00Z"), { geocodeAddress: async () => null })
  assert.equal(res.depotKnown, false)
  assert.deepEqual(res.needs, [])
  assert.equal(res.timeline.dates.length, 14)
  assert.equal(res.timeline.dates[0], "2026-12-11")
  assert.deepEqual(res.timeline.rows[0].cells.slice(0, 4).map((c) => c.kind), ["none", "stay", "stay", "none"])
})

test("frise : séjour, chantier loin sans logement, chantier proche ; équipes sans rien omises", () => {
  const tl = buildHousingTimeline({
    dates: ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18"],
    teams: [{ id: "t1", name: "Équipe 1 " }, { id: "t2", name: "Bureau" }],
    depot: montreuil,
    stays: [{ teamId: "t1", start: "2026-12-14", end: "2026-12-15", label: "Lyon" }],
    days: [
      { teamId: "t1", date: "2026-12-15", worksiteId: "lyon", position: lyon, worksiteName: "Salon Lyon" },
      { teamId: "t1", date: "2026-12-16", worksiteId: "lyon", position: lyon, worksiteName: "Salon Lyon" },
      { teamId: "t1", date: "2026-12-17", worksiteId: "lyon", position: lyon, worksiteName: "Salon Lyon" },
      { teamId: "t1", date: "2026-12-18", worksiteId: "c", position: creteil, worksiteName: "Créteil" },
    ],
  })
  assert.equal(tl.rows.length, 1)
  assert.equal(tl.rows[0].teamName, "Équipe 1")
  const cells = tl.rows[0].cells
  assert.deepEqual(cells.map((c) => c.kind), ["stay", "stay", "need", "need", "near"])
  assert.deepEqual(cells.map((c) => c.starts), [true, false, true, false, true])
  assert.equal(cells[0].label, "Lyon")
  assert.equal(cells[2].label, "Salon Lyon")
})

import { stayPrefillForNeed } from "../../src/lib/housing/housing-needs"

test("créer le séjour depuis l'alerte : départ le lendemain de la dernière nuit, logement du carnet repris", () => {
  const base = { teamId: "t1", from: "2026-12-13", to: "2026-12-16", worksiteName: "Chantier A" }
  assert.deepEqual(stayPrefillForNeed({ ...base, nearestPlace: null }), {
    teamId: "t1", housingPlaceId: "", startDate: "2026-12-13", endDate: "2026-12-17",
    address: "", city: "", zipCode: "", contactName: "", contactPhone: "", notes: "Chantier : Chantier A",
  })
  const withPlace = stayPrefillForNeed({
    ...base,
    to: "2026-12-31",
    nearestPlace: { id: "p1", name: "Hôtel", city: "Bron", distanceKm: 2, address: "3 avenue X", zipCode: "69500", hostName: "Accueil", hostPhone: "04 00 00 00 00", rating: null },
  })
  assert.equal(withPlace.endDate, "2027-01-01")
  assert.equal(withPlace.address, "3 avenue X")
  assert.equal(withPlace.contactPhone, "04 00 00 00 00")
  assert.equal(withPlace.housingPlaceId, "p1")
})

import { housingPlaceIdToSubmit } from "../../src/lib/housing/housing-prefill"

test("séjour créé depuis l'alerte : rattaché au carnet tant que l'adresse proposée est gardée", () => {
  const prefill = { housingPlaceId: "p1", address: "3 avenue X", city: "Ville A", zipCode: "11000" }
  const same = { address: "3 avenue X", city: "Ville A", zipCode: "11000" }
  assert.equal(housingPlaceIdToSubmit(prefill, same), "p1")
  assert.equal(housingPlaceIdToSubmit(prefill, { address: " 3  Avenue x ", city: "ville a ", zipCode: " 11000" }), "p1")
  assert.equal(housingPlaceIdToSubmit(prefill, { ...same, address: "12 rue Autre" }), "")
  assert.equal(housingPlaceIdToSubmit({ housingPlaceId: "", address: "" }, { address: "", city: "", zipCode: "" }), "")
  assert.equal(housingPlaceIdToSubmit(undefined, same), "")
})

test("séjour pré-rempli : changer seulement la ville ou le code postal retire le rattachement au carnet", () => {
  const prefill = { housingPlaceId: "p1", address: "3 avenue X", city: "Ville A", zipCode: "11000" }
  assert.equal(housingPlaceIdToSubmit(prefill, { address: "3 avenue X", city: "Ville B", zipCode: "11000" }), "")
  assert.equal(housingPlaceIdToSubmit(prefill, { address: "3 avenue X", city: "Ville A", zipCode: "22000" }), "")
  assert.equal(housingPlaceIdToSubmit(prefill, { address: "3 avenue X", city: "", zipCode: "11000" }), "")
  // Ville ou code postal vides au départ : les remplir change aussi l'adresse proposée.
  const sansCp = { housingPlaceId: "p1", address: "3 avenue X", city: "Ville A", zipCode: "" }
  assert.equal(housingPlaceIdToSubmit(sansCp, { address: "3 avenue X", city: "Ville A", zipCode: "" }), "p1")
  assert.equal(housingPlaceIdToSubmit(sansCp, { address: "3 avenue X", city: "Ville A", zipCode: "11000" }), "")
})

import { stayPrefillForPlace } from "../../src/lib/housing/housing-prefill"

test("réserver depuis la fiche du carnet : adresse et hôte repris, rattachement gardé tant que l'adresse ne change pas", () => {
  const prefill = stayPrefillForPlace({ id: "p1", address: "3 avenue X", city: "Bron", zipCode: null, hostName: null, hostPhone: "04 00 00 00 00" })
  assert.deepEqual(prefill, { housingPlaceId: "p1", address: "3 avenue X", city: "Bron", zipCode: "", contactName: "", contactPhone: "04 00 00 00 00" })
  assert.equal(housingPlaceIdToSubmit(prefill, { address: "3 avenue X", city: "Bron", zipCode: "" }), "p1")
})

import { compareProposedPlaces } from "../../src/lib/housing/housing-needs"

test("logement proposé pour un chantier : les lieux mal notés passent après, sinon le plus proche", () => {
  const places = [
    { id: "proche-mal-note", distanceKm: 2, rating: 1 },
    { id: "moyen-sans-note", distanceKm: 8, rating: null },
    { id: "loin-bien-note", distanceKm: 20, rating: 5 },
    { id: "deux-etoiles", distanceKm: 3, rating: 2 },
    { id: "trois-etoiles", distanceKm: 12, rating: 3 },
  ]
  assert.deepEqual([...places].sort(compareProposedPlaces).map((p) => p.id),
    ["moyen-sans-note", "trois-etoiles", "loin-bien-note", "proche-mal-note", "deux-etoiles"])
  // Seulement des lieux mal notés : le plus proche reste proposé.
  assert.equal([{ id: "a", distanceKm: 9, rating: 1 }, { id: "b", distanceKm: 4, rating: 2 }].sort(compareProposedPlaces)[0].id, "b")
})
