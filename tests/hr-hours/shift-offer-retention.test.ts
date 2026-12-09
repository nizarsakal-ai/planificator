/**
 * RGPD : suppression des propositions de remplacement terminées depuis plus d'un an. Données synthétiques, aucune base.
 */
process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test"

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import { SHIFT_OFFER_RETENTION_DAYS, isShiftOffersPurgeEnabled, purgeExpiredShiftOffers } from "@/lib/hr-hours/shift-offer-retention"
import { GET } from "@/app/api/cron/shift-offers-retention/route"

function fakeDb(count = 3) {
  const sql: string[] = []
  return { sql, db: { $executeRaw: (async (s: TemplateStringsArray) => { sql.push(s.join("?")); return count }) as never } }
}
const req = (auth?: string) => new Request("https://x/api/cron/shift-offers-retention", { headers: auth ? { authorization: auth } : {} })

describe("purge des propositions de remplacement", () => {
  it("drapeau : seule la valeur exacte \"true\" active", () => {
    assert.equal(isShiftOffersPurgeEnabled({}), false)
    assert.equal(isShiftOffersPurgeEnabled({ SHIFT_OFFERS_PURGE_ENABLED: "1" }), false)
    assert.equal(isShiftOffersPurgeEnabled({ SHIFT_OFFERS_PURGE_ENABLED: "true" }), true)
  })
  it("ne supprime que des propositions terminées, d'après la fin du créneau, jamais le créneau", async () => {
    const { db, sql } = fakeDb()
    assert.deepEqual(await purgeExpiredShiftOffers(db), { offersDeleted: 3 })
    assert.equal(SHIFT_OFFER_RETENTION_DAYS, 365)
    assert.equal(sql.length, 1)
    assert.match(sql[0], /^\s*DELETE FROM "shift_offers" o\s+USING "work_shifts" s/)
    assert.match(sql[0], /o\."status" <> 'PENDING'/)
    assert.match(sql[0], /s\."endAt" < \(now\(\) AT TIME ZONE 'UTC'\) - make_interval\(days => \?::int\)/)
    assert.doesNotMatch(sql[0], /DELETE FROM "work_shifts"|employee_availabilities/)
  })
  it("route : refus sans secret, rien si éteint, compteurs si allumé", async () => {
    const prev = process.env.CRON_SECRET
    process.env.CRON_SECRET = "s3cret"
    const a = fakeDb(); assert.equal((await GET(req(), undefined, { db: a.db, env: { SHIFT_OFFERS_PURGE_ENABLED: "true" } })).status, 401); assert.equal(a.sql.length, 0)
    const b = fakeDb(); assert.deepEqual(await (await GET(req("Bearer s3cret"), undefined, { db: b.db, env: {} })).json(), { status: "SKIPPED", reason: "DISABLED" }); assert.equal(b.sql.length, 0)
    const c = fakeDb(1); assert.deepEqual(await (await GET(req("Bearer s3cret"), undefined, { db: c.db, env: { SHIFT_OFFERS_PURGE_ENABLED: "true" } })).json(), { status: "SUCCESS", offersDeleted: 1 })
    process.env.CRON_SECRET = prev
  })
  it("planifié une fois par jour dans vercel.json", () => {
    const v = JSON.parse(readFileSync("vercel.json", "utf8")) as { crons: Array<{ path: string; schedule: string }> }
    const e = v.crons.filter((x) => x.path === "/api/cron/shift-offers-retention")
    assert.equal(e.length, 1); assert.match(e[0].schedule, /^\d+ \d+ \* \* \*$/)
  })
})
