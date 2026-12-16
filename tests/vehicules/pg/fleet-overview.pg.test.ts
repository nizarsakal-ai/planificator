/**
 * Suivi automatique des camions sur une base PostgreSQL JETABLE migrée ; IGN et prix du carburant simulés.
 * Exécution : sh tests/billing/pg/with-disposable-db.sh vehicules_suivi npm run test:vehicules:suivi:pg
 */
import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import { PrismaClient } from "@prisma/client"
import { readFleetOverview } from "@/lib/vehicules/fleet-overview-service"

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL requis (base PostgreSQL jetable migrée)")
const db = new PrismaClient()
const D = (day: number) => new Date(Date.UTC(2026, 11, day))
const now = new Date("2026-12-16T10:00:00Z")
const week = { companyId: "co", from: "2026-12-14", to: "2026-12-20" }
let calls = 0
/** Toute route fait 100 km ; les adresses sont reconnues, sauf « inconnue ». */
const fetchFn = (async (input: string | URL | Request) => {
  calls++
  const url = new URL(String(input))
  const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } })
  if (url.pathname.includes("itineraire")) return json({ distance: 100, distanceUnit: "kilometer" })
  if (url.pathname.includes("geocodage")) return json({ type: "FeatureCollection", features: url.searchParams.get("q")!.includes("inconnue") ? [] : [{ geometry: { type: "Point", coordinates: [2.45, 48.86] }, properties: { score: 0.9 } }] })
  return new Response("", { status: 503 })
}) as typeof fetch
const read = (companyId = "co") => readFleetOverview({ ...week, companyId }, { db, fetchFn, now })

before(async () => {
  for (const id of ["co", "autre"]) {
    await db.company.create({ data: { id, name: id, slug: id, address: "1 rue du Dépôt, Montreuil" } })
    await db.user.create({ data: { id: `u_${id}`, email: `${id}@essai.test`, password: "x", role: "ADMIN", companyId: id } })
    await db.employee.create({ data: { id: `e_${id}`, userId: `u_${id}`, companyId: id, firstName: "Chef", lastName: id, role: "EMPLOYEE" } })
    await db.client.create({ data: { id: `c_${id}`, name: "Client", companyId: id } })
    await db.team.create({ data: { id: `t_${id}`, name: `Équipe ${id}`, companyId: id, leaderId: `e_${id}` } })
    await db.worksite.create({ data: { id: `rouen_${id}`, name: `Rouen ${id}`, companyId: id, clientId: `c_${id}`, createdById: `u_${id}`, latitude: 49.44, longitude: 1.1 } })
    await db.truck.create({ data: { id: `tr_${id}`, matricule: `AA-${id}`, companyId: id, teamId: `t_${id}` } })
    for (const d of [15, 16, 17]) await db.assignment.create({ data: { worksiteId: `rouen_${id}`, teamId: `t_${id}`, date: D(d) } })
  }
  await db.worksite.create({ data: { id: "sans", name: "Sans adresse", companyId: "co", clientId: "c_co", createdById: "u_co", address: "adresse inconnue" } })
  await db.assignment.create({ data: { worksiteId: "sans", teamId: "t_co", date: D(19) } })
  await db.accommodation.create({ data: { companyId: "co", teamId: "t_co", createdById: "u_co", startDate: D(15), endDate: D(17), address: "2 rue du Gîte", city: "Rouen" } })
  const expense = (data: { category: string; amount: number; day: number; litres?: number; reference?: string }) =>
    db.vehicleExpense.create({ data: { companyId: "co", truckId: "tr_co", currency: "EUR", createdById: "u_co", occurredAt: new Date(D(data.day).getTime() + 12 * 3_600_000), category: data.category, amount: data.amount, litres: data.litres, reference: data.reference } })
  await expense({ category: "FUEL", amount: 100, litres: 50, day: 14 })
  await expense({ category: "OTHER", amount: 24, reference: "PEAGE", day: 15 })
  await expense({ category: "FUEL", amount: 64, reference: "BANQUE:x", day: 16 })
})
after(() => db.$disconnect())

describe("suivi automatique des camions", () => {
  it("kilomètres, carburant, péage et alertes sans aucune saisie de trajet", async () => {
    const r = await read()
    const [t] = r.trucks
    // 15 : dépôt→Rouen→gîte (200) ; 16 : gîte→Rouen→gîte (200) ; 17 : gîte→Rouen→dépôt (200).
    assert.equal(t.km, 600)
    // 600 km × 10 L/100 km × 2,00 €/L (ticket) = 120 €, plus 24 € de péage.
    assert.equal(t.fuelCost, 120); assert.equal(t.tolls, 24); assert.equal(t.total, 144)
    assert.deepEqual(t.spans.map((s) => [s.worksiteId, s.from, s.to]), [["rouen_co", "2026-12-15", "2026-12-17"], ["sans", "2026-12-19", "2026-12-19"]])
    assert.deepEqual(t.alerts.map((a) => a.kind), ["TICKET", "ADDRESS"])
    assert.equal(t.approximate, false)
    assert.deepEqual(r.worksites.map((w) => [w.name, w.km, w.total]), [["Rouen co", 600, 144]])
  })
  it("les distances restent en mémoire : le second affichage n'interroge plus l'IGN pour elles", async () => {
    calls = 0
    await read()
    assert.ok(calls <= 1, `seule l'adresse non reconnue est redemandée (${calls} appels)`)
  })
  it("chaque société ne voit que ses camions", async () => {
    const r = await read("autre")
    assert.deepEqual(r.trucks.map((t) => t.id), ["tr_autre"])
    assert.deepEqual(r.worksites.map((w) => w.worksiteId), ["rouen_autre"])
    assert.equal(r.trucks[0].tolls, 0)
  })
  it("chantier retiré du planning : les kilomètres suivent, rien n'est écrit ailleurs", async () => {
    await db.assignment.deleteMany({ where: { teamId: "t_autre", date: { gte: D(16) } } })
    const r = await read("autre")
    assert.equal(r.trucks[0].km, 200)
    assert.equal(await db.vehicleTour.count(), 0)
    assert.equal(await db.mileageEntry.count(), 0)
  })
})
