/**
 * RGPD : effacement des positions GPS, sur une vraie base PostgreSQL JETABLE (with-disposable-db.sh).
 * Vérifie que seules les coordonnées de plus de 2 mois sont effacées et que les heures restent.
 */
import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import { PrismaClient } from "@prisma/client"
import { purgeExpiredTimeclockPositions } from "@/lib/hr-hours/gps-retention"

const url = process.env.DATABASE_URL
const db = new PrismaClient({ datasources: { db: { url } } })

describe("purge GPS sur PostgreSQL", { skip: !url }, () => {
  const ids = { company: "gps_co", employee: "gps_emp", user: "gps_user" }
  before(async () => {
    await db.$executeRawUnsafe(`INSERT INTO "companies" ("id","name","slug","updatedAt") VALUES ('${ids.company}','GPS','gps-test',now())`)
    await db.$executeRawUnsafe(`INSERT INTO "users" ("id","email","password","updatedAt") VALUES ('${ids.user}','gps-test@example.invalid','x',now())`)
    await db.$executeRawUnsafe(`INSERT INTO "employees" ("id","companyId","userId","firstName","lastName","updatedAt") VALUES ('${ids.employee}','${ids.company}','${ids.user}','A','B',now())`)
    const ev = (id: string, ago: string) =>
      db.$executeRawUnsafe(`INSERT INTO "timeclock_events" ("id","companyId","employeeId","at","day","direction","source","lat","lng") VALUES ('${id}','${ids.company}','${ids.employee}', now() - interval '${ago}', (now() - interval '${ago}')::date, 'IN', 'PHONE', 48.85, 2.35)`)
    await ev("ev_old", "70 days")
    await ev("ev_new", "10 days")
    const tc = (id: string, ago: string) =>
      db.$executeRawUnsafe(`INSERT INTO "timeclocks" ("id","employeeId","companyId","date","checkInAt","checkInLat","checkInLng","checkOutAt","checkOutLat","checkOutLng","updatedAt") VALUES ('${id}','${ids.employee}','${ids.company}',(now() - interval '${ago}')::date, now() - interval '${ago}', 48.85, 2.35, now() - interval '${ago}', 48.86, 2.36, now())`)
    await tc("tc_old", "90 days")
    await tc("tc_new", "5 days")
  })
  after(async () => { await db.$disconnect() })

  it("efface les coordonnées anciennes, garde les récentes et toutes les heures ; idempotent", async () => {
    const first = await purgeExpiredTimeclockPositions(db)
    assert.deepEqual(first, { eventsCleared: 1, checkInsCleared: 1, checkOutsCleared: 1 })
    const evs = await db.$queryRawUnsafe<Array<{ id: string; lat: number | null; at: Date }>>(`SELECT "id","lat","at" FROM "timeclock_events" ORDER BY "id"`)
    assert.deepEqual(evs.map((e) => [e.id, e.lat]), [["ev_new", 48.85], ["ev_old", null]])
    assert.ok(evs.every((e) => e.at instanceof Date))
    const tcs = await db.$queryRawUnsafe<Array<{ id: string; checkInLat: number | null; checkOutLng: number | null; checkInAt: Date | null }>>(`SELECT "id","checkInLat","checkOutLng","checkInAt" FROM "timeclocks" ORDER BY "id"`)
    assert.deepEqual(tcs.map((t) => [t.id, t.checkInLat, t.checkOutLng]), [["tc_new", 48.85, 2.36], ["tc_old", null, null]])
    assert.ok(tcs.every((t) => t.checkInAt instanceof Date))
    const second = await purgeExpiredTimeclockPositions(db)
    assert.deepEqual(second, { eventsCleared: 0, checkInsCleared: 0, checkOutsCleared: 0 })
  })
})
