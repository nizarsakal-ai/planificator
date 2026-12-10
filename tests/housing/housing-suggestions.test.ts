import { test } from "node:test"
import assert from "node:assert/strict"
import { suggestHousingPlaces, housingTargetLabel } from "../../src/lib/housing/housing-suggestions"

type P = { id: string; companyId: string; name: string | null; address: string; zipCode: string | null; city: string | null; rating: number | null; beds: number | null; nightlyPriceCents: number | null; truckParking: boolean | null; hostPhone: string | null; latitude: number | null; longitude: number | null; stays: number }
const place = (id: string, extra: Partial<P>): P => ({ id, companyId: "c1", name: null, address: `${id} rue A`, zipCode: "76000", city: "Rouen", rating: null, beds: null, nightlyPriceCents: null, truckParking: null, hostPhone: null, latitude: null, longitude: null, stays: 1, ...extra })

function fakeDb(places: P[]) {
  const updates: string[] = []
  const db = {
    housingPlace: {
      findMany: async ({ where }: any) => places.filter((p) => p.companyId === where.companyId).map((p) => ({ ...p, _count: { accommodations: p.stays } })),
      updateMany: async ({ where, data }: any) => { updates.push(where.id); Object.assign(places.find((p) => p.id === where.id)!, data); return { count: 1 } },
    },
  }
  return { db: db as any, updates }
}
const ROUEN = { latitude: 49.4431, longitude: 1.0993 }
const geocoder = (map: Record<string, { latitude: number; longitude: number } | null>) => ({
  calls: [] as string[],
  async geocodeAddress(a: string) { this.calls.push(a); return Object.entries(map).find(([k]) => a.includes(k))?.[1] ?? null },
})

test("propose les lieux à moins de 30 km, du plus proche au plus loin, et écarte les autres", async () => {
  const { db } = fakeDb([
    place("loin", { latitude: 49.4944, longitude: 0.1079, zipCode: "76600" }), // Le Havre, ~78 km
    place("proche", { latitude: 49.45, longitude: 1.1 }),
    place("moyen", { latitude: 49.35, longitude: 1.0 }),
    place("autre-societe", { companyId: "c2", latitude: 49.4431, longitude: 1.0993 }),
  ])
  const r = await suggestHousingPlaces(db, "c1", { address: "1 place de la Mairie", zipCode: "76000", city: "Rouen" }, geocoder({ Mairie: ROUEN }))
  assert.ok(r)
  assert.equal(r.targetLocated, true)
  assert.deepEqual(r.suggestions.map((s) => s.id), ["proche", "moyen"])
  assert.ok(r.suggestions[0].distanceKm! < 2)
})

test("situe au passage les lieux sans position et enregistre la position", async () => {
  const { db, updates } = fakeDb([place("nouveau", { address: "5 quai Gaston", zipCode: "76000" })])
  const g = geocoder({ Mairie: ROUEN, Gaston: { latitude: 49.44, longitude: 1.09 } })
  const r = await suggestHousingPlaces(db, "c1", { address: "1 place de la Mairie", zipCode: "76000", city: "Rouen" }, g)
  assert.deepEqual(updates, ["nouveau"])
  assert.equal(r!.suggestions[0].id, "nouveau")
  assert.ok(r!.suggestions[0].distanceKm !== null)
})

test("adresse du chantier introuvable → repli sur le département, les mieux notés d'abord", async () => {
  const { db } = fakeDb([
    place("a", { rating: 3, latitude: 49.44, longitude: 1.09 }),
    place("b", { rating: 5, latitude: 49.45, longitude: 1.1 }),
    place("hors-departement", { zipCode: "27000", city: "Évreux", latitude: 49.02, longitude: 1.15 }),
  ])
  const r = await suggestHousingPlaces(db, "c1", { address: "lieu-dit inconnu", zipCode: "76000", city: null }, geocoder({}))
  assert.equal(r!.targetLocated, false)
  assert.deepEqual(r!.suggestions.map((s) => s.id), ["b", "a"])
  assert.ok(r!.suggestions.every((s) => s.distanceKm === null))
})

test("consultation sans adresse → rien à proposer", async () => {
  const { db } = fakeDb([place("a", {})])
  assert.equal(await suggestHousingPlaces(db, "c1", { address: null, zipCode: null, city: null }, geocoder({})), null)
  assert.equal(housingTargetLabel({ address: " 1 rue A ", zipCode: "76000", city: "Rouen" }), "1 rue A, 76000 Rouen")
})

test("au plus 5 propositions", async () => {
  const many = Array.from({ length: 9 }, (_, i) => place(`p${i}`, { latitude: 49.44 + i * 0.01, longitude: 1.09 }))
  const { db } = fakeDb(many)
  const r = await suggestHousingPlaces(db, "c1", { address: "1 place de la Mairie", zipCode: "76000", city: "Rouen" }, geocoder({ Mairie: ROUEN }))
  assert.equal(r!.suggestions.length, 5)
})
