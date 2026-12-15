/**
 * RGPD : suppression des messages de plus d'un an, sur une vraie base PostgreSQL JETABLE (with-disposable-db.sh).
 */
import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import { PrismaClient } from "@prisma/client"
import { purgeExpiredStaffMessages } from "@/lib/hr-hours/staff-message-retention"

const url = process.env.DATABASE_URL
const db = new PrismaClient({ datasources: { db: { url } } })

describe("purge des messages sur PostgreSQL", { skip: !url }, () => {
  before(async () => {
    await db.$executeRawUnsafe(`INSERT INTO "companies" ("id","name","slug","updatedAt") VALUES ('msg_co','MSG','msg-test',now())`)
    await db.$executeRawUnsafe(`INSERT INTO "users" ("id","email","password","updatedAt") VALUES ('msg_user','msg-test@example.invalid','x',now())`)
    await db.$executeRawUnsafe(`INSERT INTO "employees" ("id","companyId","userId","firstName","lastName","updatedAt") VALUES ('msg_emp','msg_co','msg_user','A','B',now())`)
    await db.$executeRawUnsafe(`INSERT INTO "staff_conversations" ("id","companyId","title","createdById") VALUES ('msg_conv','msg_co','Groupe','msg_emp')`)
    const m = (id: string, ago: string) => db.$executeRawUnsafe(`INSERT INTO "staff_messages" ("id","companyId","conversationId","authorId","body","createdAt") VALUES ('${id}','msg_co','msg_conv','msg_emp','texte', now() - interval '${ago}')`)
    await m("msg_old", "400 days"); await m("msg_new", "20 days")
  })
  after(async () => { await db.$disconnect() })

  it("supprime les messages anciens, garde les récents et la conversation ; idempotent", async () => {
    assert.deepEqual(await purgeExpiredStaffMessages(db), { messagesDeleted: 1 })
    const ids = await db.$queryRawUnsafe<Array<{ id: string }>>(`SELECT "id" FROM "staff_messages" ORDER BY "id"`)
    assert.deepEqual(ids.map((r) => r.id), ["msg_new"])
    const conv = await db.$queryRawUnsafe<Array<{ n: bigint }>>(`SELECT count(*) AS n FROM "staff_conversations" WHERE "id"='msg_conv'`)
    assert.equal(Number(conv[0].n), 1)
    assert.deepEqual(await purgeExpiredStaffMessages(db), { messagesDeleted: 0 })
  })
})
