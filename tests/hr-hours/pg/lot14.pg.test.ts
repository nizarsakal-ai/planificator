/**
 * Heures RH, lot 14 sur une base PostgreSQL JETABLE, jeu SYNTHÉTIQUE : distance du badgeage au chantier choisi à
 * l'arrivée, dans les présences du jour. Signalement seul : la validation ne change pas.
 * Exécution : TEST_PG_ADMIN_URL=postgresql://postgres@127.0.0.1:5432/postgres \
 *   sh tests/billing/pg/with-disposable-db.sh hr_lot14 npm run test:hr-lot14:pg
 */
import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import { PrismaClient } from "@prisma/client"
import { parseDay } from "@/lib/hr-hours/hr-hours.core"
import * as svc from "@/lib/hr-hours/attendance.service"

const db = new PrismaClient()
const t = (iso: string) => new Date(iso)
const D7 = parseDay("2026-12-07") as Date
const SITE = { lat: 48.8566, lng: 2.3522 }
const rowOf = async (employeeId: string, companyId = "coA") => (await svc.getAttendanceView(db, companyId, D7, t("2026-12-07T18:00:00Z"))).rows.find((r) => r.employee.id === employeeId)

before(async () => {
  for (const sqlText of [
    `INSERT INTO companies(id,name,slug,"updatedAt") VALUES ('coA','A','a',now()),('coB','B','b',now())`,
    `INSERT INTO users(id,email,password,"updatedAt") VALUES ('u1','1@x.test','x',now()),('u2','2@x.test','x',now()),('u3','3@x.test','x',now()),('u4','4@x.test','x',now()),('u5','5@x.test','x',now()),('uB','b@x.test','x',now())`,
    `INSERT INTO employees(id,"userId","companyId","firstName","lastName",role,"updatedAt") VALUES ('ePres','u1','coA','Ana','Près','EMPLOYEE',now()),('eLoin','u2','coA','Léo','Loin','EMPLOYEE',now()),('eSans','u3','coA','Zoé','Sans','EMPLOYEE',now()),('eFlou','u4','coA','Max','Flou','EMPLOYEE',now()),('eAutre','u5','coA','Oda','Autre','EMPLOYEE',now()),('eB','uB','coB','Bob','Durand','ADMIN',now())`,
    `INSERT INTO clients(id,name,"companyId","updatedAt") VALUES ('clA','Client A','coA',now()),('clB','Client B','coB',now())`,
  ]) await db.$executeRawUnsafe(sqlText)
  await db.worksite.create({ data: { id: "wA", name: "Chantier Mairie", clientId: "clA", companyId: "coA", createdById: "u1", latitude: SITE.lat, longitude: SITE.lng } })
  await db.worksite.create({ data: { id: "wFlou", name: "Chantier sans adresse", clientId: "clA", companyId: "coA", createdById: "u1" } })
  await db.worksite.create({ data: { id: "wB", name: "Chantier B", clientId: "clB", companyId: "coB", createdById: "uB", latitude: SITE.lat, longitude: SITE.lng } })
  const punch = (employeeId: string, iso: string, position: { lat: number; lng: number } | null, worksiteId?: string) => svc.punchFromPhone(db, { companyId: "coA", employeeId, position, worksiteId }, t(iso))
  await punch("ePres", "2026-12-07T07:00:00Z", { lat: SITE.lat + 0.001, lng: SITE.lng }, "wA")   // ≈ 110 m
  await punch("ePres", "2026-12-07T16:00:00Z", { lat: SITE.lat + 0.02, lng: SITE.lng })            // départ à ≈ 2,2 km
  await punch("eLoin", "2026-12-07T07:00:00Z", { lat: SITE.lat + 0.03, lng: SITE.lng }, "wA")     // ≈ 3,3 km
  await punch("eSans", "2026-12-07T07:00:00Z", null, "wA")                                          // position refusée
  await punch("eFlou", "2026-12-07T07:00:00Z", SITE, "wFlou")                                       // chantier non situé
  await punch("eAutre", "2026-12-07T07:00:00Z", SITE, "wB")                                         // chantier d'une autre société : ignoré
})
after(() => db.$disconnect())

describe("distance au chantier dans les présences", () => {
  it("arrivée proche : dans la zone ; le départ est mesuré lui aussi", async () => {
    const r = await rowOf("ePres")
    assert.deepEqual(r?.worksite, { name: "Chantier Mairie", located: true })
    const [arrival, leave] = r?.punches ?? []
    assert.ok(arrival.distance && arrival.distance.inZone && arrival.distance.meters > 100 && arrival.distance.meters < 120, JSON.stringify(arrival.distance))
    assert.ok(leave.distance && !leave.distance.inZone && leave.distance.meters > 2000, JSON.stringify(leave.distance))
  })
  it("arrivée lointaine : signalée, mais la présence reste validable comme avant", async () => {
    const r = await rowOf("eLoin")
    assert.ok(r?.punches[0].distance && !r.punches[0].distance.inZone && r.punches[0].distance.meters > 3000)
    assert.deepEqual(r?.assessment.flags.filter((f) => /ZONE|DIST/i.test(f)), [])
    const done = await svc.validateAttendance(db, { companyId: "coA", userId: "u1" }, "ePres", { day: "2026-12-07", status: "PRESENT", note: "" }, t("2026-12-07T18:00:00Z"))
    assert.deepEqual(done, { ok: true, value: undefined })
  })
  it("sans position, ou chantier sans coordonnées : aucune distance, aucun signalement", async () => {
    const sans = await rowOf("eSans"), flou = await rowOf("eFlou")
    assert.deepEqual([sans?.worksite, sans?.punches[0].distance], [{ name: "Chantier Mairie", located: true }, null])
    assert.deepEqual([flou?.worksite, flou?.punches[0].distance], [{ name: "Chantier sans adresse", located: false }, null])
  })
  it("chantier d'une autre société : jamais rattaché, donc ni nom ni distance", async () => {
    const r = await rowOf("eAutre")
    assert.deepEqual([r?.worksite, r?.punches[0].distance], [null, null])
    assert.equal((await db.timeclock.findFirst({ where: { employeeId: "eAutre" } }))?.worksiteId, null)
  })
  it("saisie manuelle : pas de distance (aucune position)", async () => {
    const added = await svc.addManualPunch(db, { companyId: "coA", userId: "u1" }, "eLoin", { day: "2026-12-07", time: "17:00", direction: "OUT", reason: "oubli", nextDay: false }, t("2026-12-07T18:00:00Z"))
    assert.ok(added.ok)
    const r = await rowOf("eLoin")
    assert.deepEqual(r?.punches.map((p) => [p.source, p.distance === null]), [["PHONE", false], ["MANUAL", true]])
  })
})
