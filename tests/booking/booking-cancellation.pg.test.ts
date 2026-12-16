/**
 * Annulation Booking appliquée au bon séjour, sur une base PostgreSQL JETABLE migrée.
 * Exécution : sh tests/billing/pg/with-disposable-db.sh booking_annulation npm run test:booking:annulation:pg
 */
import assert from "node:assert/strict"
import { after, before, beforeEach, describe, it } from "node:test"
import { PrismaClient } from "@prisma/client"
import { applyBookingCancellation, type BookingCancellation } from "@/lib/booking/booking-cancellation"
import { housingTaskTitle } from "@/lib/chantiers/worksite-cancellation-impact"

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL requis (base PostgreSQL jetable migrée)")
const db = new PrismaClient()
const D = (day: number) => new Date(Date.UTC(2026, 11, day))
const mail: BookingCancellation = { reference: "1234567890", address: "17 Rue des Essais", city: "Rouen", zipCode: "76000", startDate: "2026-12-16", endDate: "2026-12-23" }
const apply = (c = mail, companyId = "co") => db.$transaction((tx) => applyBookingCancellation(tx, companyId, c))
const stay = (id: string, data: object = {}, companyId = "co") => db.accommodation.create({ data: { id, companyId, teamId: `t_${companyId}`, createdById: `u_${companyId}`, startDate: D(16), endDate: D(23), address: "17 rue des essais", city: "ROUEN", zipCode: "76000", ...data } })
const status = async (id: string) => (await db.accommodation.findUniqueOrThrow({ where: { id } })).status

before(async () => {
  for (const id of ["co", "autre"]) {
    await db.company.create({ data: { id, name: id, slug: id } })
    await db.user.create({ data: { id: `u_${id}`, email: `${id}@essai.test`, password: "x", role: "ADMIN", companyId: id } })
    await db.employee.create({ data: { id: `e_${id}`, userId: `u_${id}`, companyId: id, firstName: "A", lastName: "B", role: "EMPLOYEE" } })
    await db.team.create({ data: { id: `t_${id}`, name: "HASSEN", companyId: id, leaderId: `e_${id}` } })
  }
})
beforeEach(async () => { await db.accommodation.deleteMany(); await db.pendingAccommodation.deleteMany(); await db.notification.deleteMany(); await db.task.deleteMany() })
after(() => db.$disconnect())

describe("annulation Booking", () => {
  it("même adresse et mêmes dates : séjour annulé, tâche terminée, administrateurs prévenus", async () => {
    const s = await stay("a"); await stay("autre-soc", {}, "autre"); await stay("autres-dates", { endDate: D(22) })
    const title = housingTaskTitle({ ...s, team: { name: "HASSEN" } })
    await db.task.create({ data: { companyId: "co", title, createdById: "u_co" } })
    assert.deepEqual(await apply(), { resultType: "CANCELLATION", resultEntityId: "a", matched: "STAY" })
    assert.deepEqual([await status("a"), await status("autre-soc"), await status("autres-dates")], ["CANCELLED", "UPCOMING", "UPCOMING"])
    assert.equal((await db.task.findFirstOrThrow()).status, "DONE")
    const n = await db.notification.findMany(); assert.deepEqual(n.map((x) => x.userId), ["u_co"]); assert.match(n[0].title, /HASSEN/)
  })
  it("numéro de réservation prioritaire, dans la fiche ou dans les notes ; numéro partiel refusé", async () => {
    await stay("notes", { address: "ailleurs", notes: "Réservation Booking n° 1234567890, 5 adultes" })
    await stay("partiel", { address: "ailleurs", notes: "n° 91234567890" })
    assert.equal((await apply()).resultEntityId, "notes"); assert.equal(await status("partiel"), "UPCOMING")
  })
  it("réservé de nouveau au même endroit : la nouvelle réservation n'est pas touchée", async () => {
    await stay("nouvelle", { notes: "Booking n° 9999999999" })
    assert.equal((await apply()).matched, "NONE"); assert.equal(await status("nouvelle"), "UPCOMING")
  })
  it("deux séjours possibles, ou aucun : rien n'est modifié, vérification demandée", async () => {
    await stay("x"); await stay("y")
    assert.equal((await apply()).matched, "NONE"); assert.deepEqual([await status("x"), await status("y")], ["UPCOMING", "UPCOMING"])
    assert.match((await db.notification.findFirstOrThrow()).title, /à vérifier/)
    assert.equal((await apply({ reference: null, address: null, city: null, zipCode: null, startDate: null, endDate: null })).matched, "NONE")
  })
  it("réservation encore en attente : retirée de la liste", async () => {
    await db.pendingAccommodation.create({ data: { id: "p", companyId: "co", idempotencyKey: "gmail:1", sourceKind: "GMAIL", address: "17 Rue des Essais", city: "Rouen", zipCode: "76000", startDate: D(16), endDate: D(23) } })
    assert.equal((await apply()).matched, "PENDING"); assert.equal((await db.pendingAccommodation.findUniqueOrThrow({ where: { id: "p" } })).status, "DISMISSED")
  })
})
