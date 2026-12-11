import { test } from "node:test"
import assert from "node:assert/strict"
import { updateHousingPlaceSchema } from "../../src/lib/validations/housing-place"

const base = {
  name: "", kind: "UNKNOWN", address: "12 rue A", city: "", zipCode: "", beds: "", bedrooms: "", singleBeds: "", doubleBeds: "",
  truckParking: "", kitchen: "", wifi: "", nightlyPrice: "", bookingUrl: "", hostName: "", hostPhone: "",
  hostEmail: "", supplierId: "", rating: "", ratingComment: "", notes: "",
}

test("champs vides → null, adresse gardée", () => {
  const r = updateHousingPlaceSchema.parse(base)
  assert.equal(r.address, "12 rue A")
  assert.equal(r.name, null)
  assert.equal(r.beds, null)
  assert.equal(r.truckParking, null)
  assert.equal(r.nightlyPrice, null)
  assert.equal(r.rating, null)
})

test("prix en euros avec virgule → centimes ; oui/non → booléens", () => {
  const r = updateHousingPlaceSchema.parse({ ...base, nightlyPrice: "65,50", truckParking: "yes", wifi: "no", beds: "6", rating: "4" })
  assert.equal(r.nightlyPrice, 6550)
  assert.equal(r.truckParking, true)
  assert.equal(r.wifi, false)
  assert.equal(r.beds, 6)
  assert.equal(r.rating, 4)
})

test("refuse une note hors 1–5, un lien non https et un e-mail invalide", () => {
  assert.equal(updateHousingPlaceSchema.safeParse({ ...base, rating: "6" }).success, false)
  assert.equal(updateHousingPlaceSchema.safeParse({ ...base, bookingUrl: "javascript:alert(1)" }).success, false)
  assert.equal(updateHousingPlaceSchema.safeParse({ ...base, hostEmail: "pas-un-mail" }).success, false)
  assert.equal(updateHousingPlaceSchema.safeParse({ ...base, address: "  " }).success, false)
  assert.equal(updateHousingPlaceSchema.safeParse({ ...base, kind: "CHATEAU" }).success, false)
})

test("lits séparés et doubles : lus, bornés, et couchages calculés si vides", async () => {
  const { updateHousingPlaceSchema, resolveBeds } = await import("../../src/lib/validations/housing-place")
  const { bedsSummary } = await import("../../src/lib/housing/housing-geo")
  assert.equal(resolveBeds(null, 4, 1), 6)
  assert.equal(resolveBeds(5, 4, 1), 5)
  assert.equal(resolveBeds(null, null, 2), 4)
  assert.equal(resolveBeds(null, null, null), null)
  assert.equal(bedsSummary(4, 1), "4 lits séparés · 1 lit double")
  assert.equal(bedsSummary(1, 0), "1 lit séparé")
  assert.equal(bedsSummary(null, null), null)
  const base = { name: "", kind: "HOTEL", address: "1 rue A", city: "", zipCode: "", beds: "", bedrooms: "", truckParking: "", kitchen: "", wifi: "", nightlyPrice: "", bookingUrl: "", hostName: "", hostPhone: "", hostEmail: "", supplierId: "", rating: "", ratingComment: "", notes: "" }
  const ok = updateHousingPlaceSchema.parse({ ...base, singleBeds: "4", doubleBeds: "" })
  assert.equal(ok.singleBeds, 4)
  assert.equal(ok.doubleBeds, null)
  assert.equal(updateHousingPlaceSchema.safeParse({ ...base, singleBeds: "-1", doubleBeds: "" }).success, false)
})
