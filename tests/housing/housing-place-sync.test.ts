import { test } from "node:test"
import assert from "node:assert/strict"
import { syncHousingPlaces } from "../../src/lib/housing/housing-place-sync"

type Stay = { id: string; companyId: string; address: string; city: string | null; zipCode: string | null; contactName: string | null; contactPhone: string | null; housingPlaceId: string | null; createdAt: Date }
type Place = { id: string; companyId: string; matchKey: string; name: string | null; hostName: string | null; hostPhone: string | null; [k: string]: unknown }

function fakeDb(stays: Stay[], pendings: { companyId: string; accommodationId: string; propertyName: string | null }[] = [], places: Place[] = []) {
  let n = places.length
  const db = {
    $transaction: async (run: (tx: unknown) => Promise<boolean>) => run(db),
    $queryRaw: async (_sql: TemplateStringsArray, id: string, companyId: string) =>
      places.filter(p => p.id === id && p.companyId === companyId),
    accommodation: {
      findMany: async ({ where, take }: any) =>
        stays.filter((s) => s.companyId === where.companyId && s.housingPlaceId === null)
          .filter((s) => !where.OR || s.createdAt > where.OR[0].createdAt.gt
            || (+s.createdAt === +where.OR[1].createdAt && s.id > where.OR[1].id.gt))
          .sort((a, b) => +a.createdAt - +b.createdAt || a.id.localeCompare(b.id)).slice(0, take),
      updateMany: async ({ where, data }: any) => {
        const s = stays.find((x) => x.id === where.id && x.companyId === where.companyId && x.housingPlaceId === null &&
          x.address === where.address && x.city === where.city && x.zipCode === where.zipCode &&
          x.contactName === where.contactName && x.contactPhone === where.contactPhone)
        if (!s) return { count: 0 }
        s.housingPlaceId = data.housingPlaceId
        return { count: 1 }
      },
    },
    pendingAccommodation: {
      findMany: async ({ where }: any) => pendings.filter((p) => p.companyId === where.companyId && where.accommodationId.in.includes(p.accommodationId)),
    },
    housingPlace: {
      findUnique: async ({ where }: any) => places.find((p) => p.companyId === where.companyId_matchKey.companyId && p.matchKey === where.companyId_matchKey.matchKey) ?? null,
      create: async ({ data }: any) => { const p = { name: null, hostName: null, hostPhone: null, id: `place${++n}`, ...data }; places.push(p); return p },
      findUniqueOrThrow: async () => { throw new Error("inattendu") },
      update: async ({ where, data }: any) => { const p = places.find((x) => x.id === where.id)!; Object.assign(p, data); return p },
      findMany: async ({ where }: any) => places.filter((p) => p.companyId === where.companyId && p.name !== null),
      updateMany: async ({ where, data }: any) => {
        const hit = places.filter((p) => p.companyId === where.companyId && where.id.in.includes(p.id))
        hit.forEach((p) => Object.assign(p, data))
        return { count: hit.length }
      },
    },
  }
  return { db: db as any, places, stays }
}

const stay = (id: string, address: string, extra: Partial<Stay> = {}): Stay => ({
  id, companyId: "c1", address, city: null, zipCode: null, contactName: null, contactPhone: null, housingPlaceId: null,
  createdAt: new Date(2026, 0, Number(id.replace(/\D/g, "")) || 1), ...extra,
})

test("deux séjours à la même adresse saisie différemment → un seul lieu", async () => {
  const { db, places, stays } = fakeDb([
    stay("s1", "12 av. Jean-Jaurès, 76000 Rouen", { contactPhone: "0600000000" }),
    stay("s2", "12 avenue Jean Jaures", { zipCode: "76000", city: "Rouen" }),
  ], [{ companyId: "c1", accommodationId: "s1", propertyName: "Hôtel du Port" }])
  const r = await syncHousingPlaces(db, "c1")
  assert.equal(r.linked, 2)
  assert.equal(r.createdPlaces, 1)
  assert.equal(places.length, 1)
  assert.equal(places[0].name, "Hôtel du Port")
  assert.equal(places[0].hostPhone, "0600000000")
  assert.equal(places[0].zipCode, "76000")
  assert.equal(places[0].address, "12 av. Jean-Jaurès")
  assert.equal(places[0].city, "Rouen")
  assert.ok(stays.every((s) => s.housingPlaceId === places[0].id))
})

test("n'écrase jamais une fiche complétée à la main, complète seulement les vides", async () => {
  const existing: Place = { id: "p1", companyId: "c1", matchKey: "5 rue verte|75011", address: "5 rue Verte", city: "Paris", zipCode: "75011", name: "Résidence Nizar", hostName: null, hostPhone: "0111111111" }
  const { db, places } = fakeDb([stay("s1", "5 rue Verte", { zipCode: "75011", city: "Paris", contactName: "M. Martin", contactPhone: "0699999999" })],
    [{ companyId: "c1", accommodationId: "s1", propertyName: "Autre nom" }], [existing])
  const r = await syncHousingPlaces(db, "c1")
  assert.equal(r.createdPlaces, 0)
  assert.equal(places[0].name, "Résidence Nizar")
  assert.equal(places[0].hostPhone, "0111111111")
  assert.equal(places[0].hostName, "M. Martin")
})

test("ne touche pas aux séjours d'une autre entreprise ni aux séjours déjà rangés", async () => {
  const { db, places, stays } = fakeDb([
    stay("s1", "1 rue A", { zipCode: "13001", companyId: "c2" }),
    stay("s2", "1 rue A", { zipCode: "13001", housingPlaceId: "deja" }),
  ])
  const r = await syncHousingPlaces(db, "c1")
  assert.equal(r.linked, 0)
  assert.equal(places.length, 0)
  assert.equal(stays[0].housingPlaceId, null)
  assert.equal(stays[1].housingPlaceId, "deja")
})

test("lot borné : signale qu'il en reste", async () => {
  const { db } = fakeDb([stay("s1", "1 rue A", { zipCode: "13001" }), stay("s2", "2 rue A", { zipCode: "13001" }), stay("s3", "3 rue A", { zipCode: "13001" })])
  const r = await syncHousingPlaces(db, "c1", { limit: 2 })
  assert.equal(r.linked, 2)
  assert.equal(r.remaining, true)
  const r2 = await syncHousingPlaces(db, "c1", { limit: 2 })
  assert.equal(r2.linked, 1)
  assert.equal(r2.remaining, false)
})

test("adresse inexploitable → séjour laissé de côté", async () => {
  const { db } = fakeDb([stay("s1", " , ")])
  const r = await syncHousingPlaces(db, "c1")
  assert.equal(r.skipped, 1)
  assert.equal(r.linked, 0)
})

test("efface les noms mal lus déjà enregistrés, garde les vrais noms", async () => {
  const { db, places } = fakeDb([], [], [
    { id: "a", companyId: "c1", matchKey: "a", name: "ement à Arles est confirmé.", hostName: null, hostPhone: null, address: "474 Chemin de la Prairie" },
    { id: "b", companyId: "c1", matchKey: "b", name: "CASA JAUNE", hostName: null, hostPhone: null, address: "3 rue B" },
    { id: "c", companyId: "c2", matchKey: "c", name: "de vacances à Alzonne est confirmée.", hostName: null, hostPhone: null, address: "x" },
  ])
  await syncHousingPlaces(db, "c1")
  assert.deepEqual(places.map((p) => p.name), [null, "CASA JAUNE", "de vacances à Alzonne est confirmée."])
})

test("carnet : ville incertaine, autre commune ou rue corrigée sur la fiche, aucun lien ni contact copié", async () => {
  for (const [city, address] of [[null, "5 rue Verte"], ["Ville B", "5 rue Verte"], ["Ville A", "7 rue Bleue"]] as const) {
    const existing: Place = { id: "p1", companyId: "c1", matchKey: "5 rue verte|12345", address, city,
      zipCode: "12345", name: null, hostName: null, hostPhone: null }
    const { db, stays } = fakeDb([stay("s1", "5 rue Verte", { zipCode: "12345", city: "Ville A", contactName: "Test" })], [], [existing])
    const result = await syncHousingPlaces(db, "c1")
    assert.equal(result.skipped, 1)
    assert.equal(existing.hostName, null)
    assert.equal(stays[0].housingPlaceId, null)
  }
})

test("carnet : changement concurrent de la fiche ou prise du séjour, aucune coordonnée propagée", async () => {
  for (const mode of ["fiche", "séjour"]) {
    const original: Place = { id: "p1", companyId: "c1", matchKey: "5 rue verte|12345", address: "5 rue Verte",
      city: "Ville A", zipCode: "12345", name: null, hostName: null, hostPhone: null }
    const { db, stays } = fakeDb([stay("s1", "5 rue Verte", { zipCode: "12345", city: "Ville A", contactName: "Test" })], [], [original])
    db.$transaction = async (run: (tx: unknown) => Promise<boolean>) => {
      if (mode === "fiche") original.city = "Ville B"
      else stays[0].housingPlaceId = "autre"
      return run(db)
    }
    const result = await syncHousingPlaces(db, "c1")
    assert.equal(result.linked, 0)
    assert.equal(original.hostName, null)
    assert.equal(stays[0].housingPlaceId, mode === "fiche" ? null : "autre")
  }
})

test("carnet : le code postal espacé est conservé et deux codes distincts ne partagent jamais leurs contacts", async () => {
  const { db, stays, places } = fakeDb([
    stay("s1", "5 rue Verte", { city: "Ville A", zipCode: "12 345" }),
    stay("s2", "5 rue Verte", { city: "Ville A", zipCode: "12 346", contactName: "Autre" }),
    stay("s3", "5 rue Verte", { city: "Ville A", zipCode: "12345" }),
  ])
  const r = await syncHousingPlaces(db, "c1")
  assert.equal(places.length, 2)
  assert.equal(places[0].zipCode, "12345")
  assert.equal(places[1].zipCode, "12346")
  assert.equal(places[0].hostName, null)
  assert.equal(places[1].hostName, "Autre")
  assert.equal(r.linked, 3)
  assert.equal(stays[0].housingPlaceId, stays[2].housingPlaceId)
  assert.notEqual(stays[0].housingPlaceId, stays[1].housingPlaceId)
})

test("rattrapage : 200 séjours non exploitables à date identique ne bloquent pas le 201e", async () => {
  const createdAt = new Date("2026-01-01T10:00:00Z")
  const bad = Array.from({ length: 200 }, (_, i) => stay("s" + String(i).padStart(3, "0"), " , ", { createdAt }))
  const valid = stay("s200", "5 rue Verte", { createdAt, city: "Ville A", zipCode: "12345" })
  const { db } = fakeDb([...bad, valid])
  const first = await syncHousingPlaces(db, "c1")
  assert.equal(first.skipped, 200)
  assert.equal(first.linked, 0)
  assert.deepEqual(first.next, { createdAt, id: "s199" })
  const last = await syncHousingPlaces(db, "c1", { after: first.next })
  assert.equal(last.linked, 1)
  assert.equal(last.next, undefined)
  assert.ok(valid.housingPlaceId)
})
