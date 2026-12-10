import { test } from "node:test"
import assert from "node:assert/strict"
import { updateHousingPlaceSchema } from "../../src/lib/validations/housing-place"

const base = {
  name: "", kind: "UNKNOWN", address: "12 rue A", city: "", zipCode: "", beds: "", bedrooms: "",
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
