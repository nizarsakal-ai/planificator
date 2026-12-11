/**
 * RGPD : suppression des propositions de remplacement, sur une vraie base PostgreSQL JETABLE (with-disposable-db.sh).
 */
import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import { PrismaClient } from "@prisma/client"
import { purgeExpiredShiftOffers } from "@/lib/hr-hours/shift-offer-retention"

const url = process.env.DATABASE_URL
const db = new PrismaClient({ datasources: { db: { url } } })

describe("purge des propositions sur PostgreSQL", { skip: !url }, () => {
  before(async () => {
    await db.$executeRawUnsafe(`INSERT INTO "companies" ("id","name","slug","updatedAt") VALUES ('so_co','SO','so-test',now())`)
    await db.$executeRawUnsafe(`INSERT INTO "users" ("id","email","password","updatedAt") VALUES ('so_user','so-test@example.invalid','x',now())`)
    await db.$executeRawUnsafe(`INSERT INTO "employees" ("id","companyId","userId","firstName","lastName","updatedAt") VALUES ('so_emp','so_co','so_user','A','B',now())`)
    const shift = (id: string, ago: string) => db.$executeRawUnsafe(`INSERT INTO "work_shifts" ("id","companyId","employeeId","startAt","endAt","createdById","updatedAt") VALUES ('${id}','so_co','so_emp', now() - interval '${ago}' - interval '8 hours', now() - interval '${ago}', 'so_user', now())`)
    await shift("sh_old", "400 days"); await shift("sh_new", "30 days")
    const offer = (id: string, shiftId: string, status: string) => db.$executeRawUnsafe(`INSERT INTO "shift_offers" ("id","companyId","shiftId","employeeId","status","createdById") VALUES ('${id}','so_co','${shiftId}','so_emp','${status}','so_user')`)
    await offer("of_old_done", "sh_old", "DECLINED")
    await offer("of_old_pending", "sh_old", "PENDING")
    await offer("of_new_done", "sh_new", "ACCEPTED")
  })
  after(async () => { await db.$disconnect() })

  it("supprime seulement les propositions terminées d'un créneau fini depuis plus d'un an ; garde les créneaux ; idempotent", async () => {
    assert.deepEqual(await purgeExpiredShiftOffers(db), { offersDeleted: 1 })
    const ids = await db.$queryRawUnsafe<Array<{ id: string }>>(`SELECT "id" FROM "shift_offers" ORDER BY "id"`)
    assert.deepEqual(ids.map((r) => r.id), ["of_new_done", "of_old_pending"])
    const shifts = await db.$queryRawUnsafe<Array<{ n: bigint }>>(`SELECT count(*) AS n FROM "work_shifts"`)
    assert.equal(Number(shifts[0].n), 2)
    assert.deepEqual(await purgeExpiredShiftOffers(db), { offersDeleted: 0 })
  })
})
