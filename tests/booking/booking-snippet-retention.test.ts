/**
 * RGPD : effacement des extraits d'e-mails Booking 12 mois après la fin du séjour. Données synthétiques, aucune base.
 */
process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test"

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import { BOOKING_SNIPPET_RETENTION_MONTHS, isBookingSnippetsPurgeEnabled, purgeExpiredBookingSnippets } from "@/lib/booking/booking-snippet-retention"
import { GET } from "@/app/api/cron/booking-snippets-retention/route"

function fakeDb(count = 5) {
  const sql: string[] = []
  return { sql, db: { $executeRaw: (async (s: TemplateStringsArray) => { sql.push(s.join("?")); return count }) as never } }
}
const req = (auth?: string) => new Request("https://x/api/cron/booking-snippets-retention", { headers: auth ? { authorization: auth } : {} })
const FLAG = { BOOKING_SNIPPETS_PURGE_ENABLED: "true" }

describe("purge des extraits d'e-mails Booking", () => {
  it("drapeau : seule la valeur exacte \"true\" active", () => {
    assert.equal(isBookingSnippetsPurgeEnabled({}), false)
    assert.equal(isBookingSnippetsPurgeEnabled({ BOOKING_SNIPPETS_PURGE_ENABLED: "TRUE" }), false)
    assert.equal(isBookingSnippetsPurgeEnabled(FLAG), true)
  })
  it("met seulement l'extrait à NULL, réservations traitées, âge par la base après la fin du séjour", async () => {
    const { db, sql } = fakeDb()
    assert.deepEqual(await purgeExpiredBookingSnippets(db), { snippetsCleared: 5 })
    assert.equal(BOOKING_SNIPPET_RETENTION_MONTHS, 12)
    assert.equal(sql.length, 1)
    const q = sql[0].replace(/\s+/g, " ").trim()
    assert.match(q, /^UPDATE "pending_accommodations" SET "rawEmailSnippet" = NULL WHERE/)
    assert.match(q, /"status"::text IN \('CONFIRMED', 'DISMISSED'\)/)
    assert.match(q, /COALESCE\("endDate", "createdAt"::date\) < \(\(now\(\) AT TIME ZONE 'UTC'\) - make_interval\(months => \?::int\)\)::date$/)
    assert.doesNotMatch(q, /DELETE|"accommodations"/)
  })
  it("route : refus sans secret, rien si éteint, compteurs si allumé", async () => {
    const prev = process.env.CRON_SECRET
    process.env.CRON_SECRET = "s3cret"
    try {
      const a = fakeDb(); assert.equal((await GET(req(), undefined, { db: a.db, env: FLAG })).status, 401); assert.equal(a.sql.length, 0)
      const b = fakeDb(); const off = await GET(req("Bearer s3cret"), undefined, { db: b.db, env: {} })
      assert.deepEqual(await off.json(), { status: "SKIPPED", reason: "DISABLED" }); assert.equal(b.sql.length, 0)
      const c = fakeDb(2); const on = await GET(req("Bearer s3cret"), undefined, { db: c.db, env: FLAG })
      assert.deepEqual(await on.json(), { status: "SUCCESS", snippetsCleared: 2 })
    } finally { process.env.CRON_SECRET = prev }
  })
  it("planifié une fois par jour dans vercel.json", () => {
    const v = JSON.parse(readFileSync("vercel.json", "utf8")) as { crons: Array<{ path: string; schedule: string }> }
    const e = v.crons.filter((x) => x.path === "/api/cron/booking-snippets-retention")
    assert.equal(e.length, 1); assert.match(e[0].schedule, /^\d+ \d+ \* \* \*$/)
  })
})
