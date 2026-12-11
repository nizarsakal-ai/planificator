import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { loadInterventionExtras, toPreparation, toTravel, travelLabel } from "@/lib/dashboard/next-intervention-extras"
import { PLANNED_MILEAGE_DEPOT_COMPANY_IDS } from "@/lib/vehicules/planned-mileage-domain"

describe("fiche Prochaine intervention : compléments", () => {
  it("distance et durée arrondies, « ≈ » si estimée", () => {
    assert.equal(travelLabel(toTravel(18.4, "ROUTE")!), "18 km · 20 min")
    assert.equal(travelLabel(toTravel(18.4, "ESTIMATE")!), "≈ 18 km · 20 min")
    assert.equal(travelLabel(toTravel(130, "ROUTE")!), "130 km · 2 h 10")
    assert.equal(travelLabel(toTravel(0.2, "ROUTE")!), "1 km · 5 min")
    assert.equal(toTravel(Number.NaN, "ROUTE"), null)
  })

  it("préparation : terminées sur total, rien sans tâche", () => {
    assert.deepEqual(toPreparation([{ status: "DONE", count: 4 }, { status: "TODO", count: 1 }]), { done: 4, total: 5 })
    assert.equal(toPreparation([]), null)
  })

  it("sans dépôt connu : aucune distance, aucune requête au cache", async () => {
    let cacheReads = 0
    const db = {
      $queryRaw: async () => { cacheReads += 1; return [] },
      task: { groupBy: async () => [{ status: "DONE", _count: { _all: 2 } }, { status: "TODO", _count: { _all: 1 } }] },
    }
    const extras = await loadInterventionExtras(db as never, "autre-societe", { id: "w1", address: "Lyon", latitude: 45.7, longitude: 4.8 })
    assert.equal(extras.travel, null)
    assert.equal(cacheReads, 0)
    assert.deepEqual(extras.preparation, { done: 2, total: 3 })
  })

  it("dépôt connu : itinéraire du cache, sinon vol d'oiseau majoré", async () => {
    const companyId = PLANNED_MILEAGE_DEPOT_COMPANY_IDS[0]
    const task = { groupBy: async () => [] }
    const cached = await loadInterventionExtras({ $queryRaw: async () => [{ value: { oneWayKm: 32, source: "ROUTE" } }], task } as never, companyId, { id: "w1", address: "Lyon", latitude: null, longitude: null })
    assert.deepEqual(cached.travel, { km: 32, minutes: 30, estimated: false })
    const estimated = await loadInterventionExtras({ $queryRaw: async () => [], task } as never, companyId, { id: "w1", address: null, latitude: 48.9, longitude: 2.5 })
    assert.equal(estimated.travel?.estimated, true)
    const unknown = await loadInterventionExtras({ $queryRaw: async () => [], task } as never, companyId, { id: "w1", address: "x", latitude: null, longitude: null })
    assert.equal(unknown.travel, null)
    assert.equal(unknown.preparation, null)
  })
})
