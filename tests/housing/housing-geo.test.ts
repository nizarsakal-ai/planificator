import { test } from "node:test"
import assert from "node:assert/strict"
import { buildBookingSearchUrl, departmentOf, distanceKm } from "../../src/lib/housing/housing-geo"
import { parseIgnGeocodeResponse, createHousingGeocoder } from "../../src/lib/housing/housing-geocode"

test("distanceKm : Rouen → Le Havre ≈ 78 km, même point = 0", () => {
  const rouen = { latitude: 49.4431, longitude: 1.0993 }
  const havre = { latitude: 49.4944, longitude: 0.1079 }
  const d = distanceKm(rouen, havre)
  assert.ok(d > 70 && d < 80, `distance ${d}`)
  assert.equal(distanceKm(rouen, rouen), 0)
})

test("departmentOf : métropole, outre-mer, absent", () => {
  assert.equal(departmentOf("76000"), "76")
  assert.equal(departmentOf("12 rue A, 13001 Marseille"), "13")
  assert.equal(departmentOf("97411"), "974")
  assert.equal(departmentOf(null), null)
  assert.equal(departmentOf("Rouen"), null)
})

test("lien Booking : lieu, dates (départ le lendemain du dernier jour), personnes et chambres", () => {
  const url = new URL(buildBookingSearchUrl({
    destination: "76000 Rouen", checkin: new Date("2027-01-11T00:00:00Z"), checkout: new Date("2027-01-15T00:00:00Z"), adults: 4, rooms: 2,
  }))
  assert.equal(url.hostname, "www.booking.com")
  assert.equal(url.searchParams.get("ss"), "76000 Rouen")
  assert.equal(url.searchParams.get("checkin"), "2027-01-11")
  assert.equal(url.searchParams.get("checkout"), "2027-01-16")
  assert.equal(url.searchParams.get("group_adults"), "4")
  assert.equal(url.searchParams.get("no_rooms"), "2")
})

test("lien Booking : sans date, pas de dates ; valeurs bornées ; fin avant début corrigée", () => {
  const noDates = new URL(buildBookingSearchUrl({ destination: "Rouen", adults: 0, rooms: 9 }))
  assert.equal(noDates.searchParams.get("checkin"), null)
  assert.equal(noDates.searchParams.get("group_adults"), "1")
  assert.equal(noDates.searchParams.get("no_rooms"), "1")
  const inverted = new URL(buildBookingSearchUrl({ destination: "Rouen", checkin: new Date("2027-01-11T00:00:00Z"), checkout: new Date("2027-01-01T00:00:00Z"), adults: 2, rooms: 1 }))
  assert.equal(inverted.searchParams.get("checkout"), "2027-01-12")
})

test("réponse IGN : point lu, score faible ou réponse bizarre → null", () => {
  const ok = { features: [{ geometry: { type: "Point", coordinates: [1.0993, 49.4431] }, properties: { score: 0.9 } }] }
  assert.deepEqual(parseIgnGeocodeResponse(ok), { latitude: 49.4431, longitude: 1.0993 })
  assert.equal(parseIgnGeocodeResponse({ features: [{ geometry: { type: "Point", coordinates: [1, 49] }, properties: { score: 0.2 } }] }), null)
  assert.equal(parseIgnGeocodeResponse({ features: [] }), null)
  assert.equal(parseIgnGeocodeResponse(null), null)
  assert.equal(parseIgnGeocodeResponse({ features: [{ geometry: { type: "Point", coordinates: ["1", 49] }, properties: { score: 1 } }] }), null)
})

test("géocodeur : panne réseau ou erreur HTTP → null, jamais d'exception", async () => {
  const down = createHousingGeocoder((async () => { throw new Error("réseau") }) as unknown as typeof fetch)
  assert.equal(await down.geocodeAddress("12 rue A, 76000 Rouen"), null)
  const http500 = createHousingGeocoder((async () => new Response("x", { status: 500 })) as unknown as typeof fetch)
  assert.equal(await http500.geocodeAddress("12 rue A, 76000 Rouen"), null)
  let called = false
  const tooShort = createHousingGeocoder((async () => { called = true; return new Response("{}") }) as unknown as typeof fetch)
  assert.equal(await tooShort.geocodeAddress("  "), null)
  assert.equal(called, false)
})
