/**
 * RGPD : suppression des messages de la messagerie interne de plus d'un an. Données synthétiques, aucune base.
 */
process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test"

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import { STAFF_MESSAGE_RETENTION_DAYS, isStaffMessagesPurgeEnabled, purgeExpiredStaffMessages } from "@/lib/hr-hours/staff-message-retention"
import { GET } from "@/app/api/cron/staff-messages-retention/route"

function fakeDb(count = 4) {
  const sql: string[] = []
  return { sql, db: { $executeRaw: (async (s: TemplateStringsArray) => { sql.push(s.join("?")); return count }) as never } }
}
const req = (auth?: string) => new Request("https://x/api/cron/staff-messages-retention", { headers: auth ? { authorization: auth } : {} })

describe("purge des messages de la messagerie interne", () => {
  it("drapeau : seule la valeur exacte \"true\" active", () => {
    assert.equal(isStaffMessagesPurgeEnabled({}), false)
    assert.equal(isStaffMessagesPurgeEnabled({ STAFF_MESSAGES_PURGE_ENABLED: "yes" }), false)
    assert.equal(isStaffMessagesPurgeEnabled({ STAFF_MESSAGES_PURGE_ENABLED: "true" }), true)
  })
  it("ne supprime que les messages de plus d'un an et leurs pièces jointes, âge calculé par la base", async () => {
    const { db, sql } = fakeDb()
    assert.deepEqual(await purgeExpiredStaffMessages(db), { messagesDeleted: 4 })
    assert.equal(STAFF_MESSAGE_RETENTION_DAYS, 365)
    assert.equal(sql.length, 1)
    // Depuis le lot 18 : les messages expirés et le contenu de leurs pièces jointes partent dans la même instruction.
    const q = sql[0].replace(/\s+/g, " ").trim()
    assert.match(q, /SELECT "id" FROM "staff_messages" WHERE "createdAt" < \(now\(\) AT TIME ZONE 'UTC'\) - make_interval\(days => \?::int\)/)
    assert.match(q, /DELETE FROM "staff_message_files" WHERE "messageId" IN \(SELECT "id" FROM "expired"\)/)
    assert.match(q, /DELETE FROM "staff_messages" WHERE "id" IN \(SELECT "id" FROM "expired"\)$/)
    assert.doesNotMatch(sql[0], /staff_conversations|staff_participants/)
  })
  it("route : refus sans secret, rien si éteint, compteurs si allumé", async () => {
    const prev = process.env.CRON_SECRET
    process.env.CRON_SECRET = "s3cret"
    const a = fakeDb(); assert.equal((await GET(req(), undefined, { db: a.db, env: { STAFF_MESSAGES_PURGE_ENABLED: "true" } })).status, 401); assert.equal(a.sql.length, 0)
    const b = fakeDb(); const off = await GET(req("Bearer s3cret"), undefined, { db: b.db, env: {} })
    assert.deepEqual(await off.json(), { status: "SKIPPED", reason: "DISABLED" }); assert.equal(b.sql.length, 0)
    const c = fakeDb(2); const on = await GET(req("Bearer s3cret"), undefined, { db: c.db, env: { STAFF_MESSAGES_PURGE_ENABLED: "true" } })
    assert.deepEqual(await on.json(), { status: "SUCCESS", messagesDeleted: 2 })
    process.env.CRON_SECRET = prev
  })
  it("planifié une fois par jour dans vercel.json", () => {
    const v = JSON.parse(readFileSync("vercel.json", "utf8")) as { crons: Array<{ path: string; schedule: string }> }
    const e = v.crons.filter((x) => x.path === "/api/cron/staff-messages-retention")
    assert.equal(e.length, 1); assert.match(e[0].schedule, /^\d+ \d+ \* \* \*$/)
  })
})
