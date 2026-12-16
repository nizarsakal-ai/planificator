/**
 * Annulation d'un chantier et de tout son parcours, sur une base PostgreSQL JETABLE migrée (vraies contraintes et déclencheurs).
 * Exécution : TEST_PG_ADMIN_URL=postgresql://postgres@127.0.0.1:5432/postgres \
 *   sh tests/billing/pg/with-disposable-db.sh chantiers npm run test:chantiers:pg
 */
import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import { PrismaClient } from "@prisma/client"
import { cancelWorksiteCore, restoreWorksiteCore } from "@/lib/chantiers/worksite-cancellation.core"
import { housingTaskTitle, loadCancellationImpact, toPreview } from "@/lib/chantiers/worksite-cancellation-impact"

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL requis (base PostgreSQL jetable migrée)")
const db = new PrismaClient()
const D = (day: number) => new Date(Date.UTC(2026, 11, day))
const actor = { companyId: "co", actorUserId: "admin" }
const args = { worksiteId: "w1", companyId: "co", todayYmd: "2026-12-16" }

before(async () => {
  for (const id of ["co", "autre"]) await db.company.create({ data: { id, name: id, slug: id } })
  for (const id of ["admin", "chef", "chauffeur"]) await db.user.create({ data: { id, email: `${id}@essai.test`, name: id, password: "x", role: id === "admin" ? "ADMIN" : "EMPLOYEE", companyId: "co" } })
  for (const id of ["chef", "chauffeur"]) await db.employee.create({ data: { id: `e_${id}`, userId: id, companyId: "co", firstName: id, lastName: "X", role: "EMPLOYEE" } })
  for (const id of ["t1", "t2"]) await db.team.create({ data: { id, name: id, companyId: "co", leaderId: "e_chef" } })
  await db.client.create({ data: { id: "cl", name: "Client", companyId: "co" } })
  for (const id of ["w1", "w2"]) await db.worksite.create({ data: { id, name: id, companyId: "co", clientId: "cl", createdById: "admin", status: "IN_PROGRESS", startDate: D(14), endDate: D(20) } })
  for (const day of [14, 15, 16, 17, 18]) await db.assignment.create({ data: { worksiteId: "w1", teamId: "t1", date: D(day) } })
  await db.assignment.create({ data: { worksiteId: "w2", teamId: "t2", date: D(17) } })
  const stay = (id: string, teamId: string, from: number, to: number, status: "UPCOMING" | "CANCELLED" = "UPCOMING") =>
    db.accommodation.create({ data: { id, companyId: "co", teamId, createdById: "admin", startDate: D(from), endDate: D(to), address: `rue ${id}`, city: id, status } })
  await stay("utile", "t1", 16, 19); await stay("fini", "t1", 14, 16); await stay("deja", "t1", 17, 18, "CANCELLED"); await stay("equipe2", "t2", 16, 19); await stay("plus-tard", "t1", 26, 28)
  await db.truck.create({ data: { id: "tr", matricule: "AA-123-AA", companyId: "co" } })
  const tour = (id: string, from: number, sites: (string | null)[]) => db.vehicleTour.create({ data: {
    id, companyId: "co", truckId: "tr", title: id, startsAt: D(from), endsAt: D(from + 1), createdById: "admin", chauffeurId: "e_chauffeur",
    stops: { create: sites.map((worksiteId, position) => ({ position, label: "Étape", address: "12 rue X", worksiteId, validatedById: "admin" })) },
  } })
  await tour("seule", 17, ["w1"]); await tour("partagee", 19, ["w1", "w2"]); await tour("ailleurs", 21, ["w2"]); await tour("passee", 10, ["w1"])
  for (const id of ["eq1", "eq2"]) await db.equipment.create({ data: { id, companyId: "co", number: id, name: "Nacelle", category: "Levage", ownership: "OWNED" } })
  await db.equipmentBooking.create({ data: { id: "b1", companyId: "co", equipmentId: "eq1", worksiteId: "w1", startAt: D(17), endAt: D(18), createdById: "admin" } })
  await db.equipmentBooking.create({ data: { id: "b2", companyId: "co", equipmentId: "eq2", worksiteId: "w2", startAt: D(17), endAt: D(18), createdById: "admin" } })
})
after(() => db.$disconnect())

describe("annulation d'un chantier : tout le parcours suit", () => {
  it("l'aperçu n'écrit rien et ne retient que ce qui dépend du chantier", async () => {
    const p = toPreview(await loadCancellationImpact(db, args))
    assert.equal(p.days, 3)
    assert.equal(p.tours.length, 1); assert.match(p.tours[0], /^seule \(AA-123-AA, 17\/12\/2026\)/)
    assert.deepEqual(p.equipment, ["Nacelle (eq1)"])
    assert.equal(p.followUps.length, 2)
    assert.match(p.followUps[0], /logement — t1, utile/); assert.match(p.followUps[1], /étape de la tournée — partagee/)
    assert.equal(await db.task.count(), 0)
    assert.equal((await db.worksite.findUniqueOrThrow({ where: { id: "w1" } })).status, "IN_PROGRESS")
  })

  it("une autre société ne peut rien annuler", async () => {
    const r = await db.$transaction((tx) => cancelWorksiteCore(tx, { worksiteId: "w1", reason: "x", todayYmd: args.todayYmd }, { companyId: "autre", actorUserId: "admin" }))
    assert.equal(r.ok, false)
  })

  it("annule planning, tournée et matériel ; le logement reste réservé avec une demande urgente", async () => {
    const r = await db.$transaction((tx) => cancelWorksiteCore(tx, { worksiteId: "w1", reason: "Client", todayYmd: args.todayYmd }, actor))
    assert.deepEqual(r, { ok: true, data: { followUps: 2 } })
    assert.equal(await db.assignment.count({ where: { worksiteId: "w1" } }), 2)
    assert.equal(await db.assignment.count({ where: { worksiteId: "w2" } }), 1)
    const tours = Object.fromEntries((await db.vehicleTour.findMany()).map((t) => [t.id, t.status]))
    assert.deepEqual(tours, { seule: "CANCELLED", partagee: "PLANNED", ailleurs: "PLANNED", passee: "PLANNED" })
    const bookings = Object.fromEntries((await db.equipmentBooking.findMany()).map((b) => [b.id, b.status]))
    assert.deepEqual(bookings, { b1: "CANCELLED", b2: "RESERVED" })
    const stay = await db.accommodation.findUniqueOrThrow({ where: { id: "utile" }, include: { team: true } })
    assert.equal(stay.status, "UPCOMING")
    const task = await db.task.findFirstOrThrow({ where: { title: housingTaskTitle(stay) } })
    assert.equal(task.priority, "HIGH"); assert.equal(task.worksiteId, "w1")
    assert.deepEqual((await db.notification.findMany({ orderBy: { userId: "asc" } })).map((n) => n.userId), ["chauffeur", "chef"])
    assert.equal(await db.vehicleAuditLog.count({ where: { action: "TOUR_CANCEL", entityId: "seule" } }), 1)
  })

  it("remise en route : les demandes ouvertes sont retirées, celles terminées restent", async () => {
    const [first] = await db.task.findMany({ orderBy: { title: "asc" } })
    await db.task.update({ where: { id: first.id }, data: { status: "DONE" } })
    await db.$transaction((tx) => restoreWorksiteCore(tx, { worksiteId: "w1" }, actor))
    assert.deepEqual((await db.task.findMany()).map((t) => t.id), [first.id])
    assert.equal((await db.worksite.findUniqueOrThrow({ where: { id: "w1" } })).status, "PLANNED")
  })
})
