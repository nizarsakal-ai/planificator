/**
 * RGPD : effacement des positions GPS des pointages au bout de 2 mois. Données synthétiques, aucune base.
 */
process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test"

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import {
  TIMECLOCK_GPS_RETENTION_MONTHS,
  isTimeclockGpsPurgeEnabled,
  purgeExpiredTimeclockPositions,
} from "@/lib/hr-hours/gps-retention"
import { GET } from "@/app/api/cron/timeclock-gps-retention/route"

function fakeDb(counts: number[] = [3, 2, 1]) {
  const sql: string[] = []
  let i = 0
  return {
    sql,
    db: {
      $executeRaw: (async (strings: TemplateStringsArray) => {
        sql.push(strings.join("?"))
        return counts[i++] ?? 0
      }) as never,
    },
  }
}

const req = (auth?: string) => new Request("https://x/api/cron/timeclock-gps-retention", { headers: auth ? { authorization: auth } : {} })

describe("purge GPS des pointages", () => {
  it("drapeau : seule la valeur exacte \"true\" active", () => {
    assert.equal(isTimeclockGpsPurgeEnabled({}), false)
    assert.equal(isTimeclockGpsPurgeEnabled({ TIMECLOCK_GPS_PURGE_ENABLED: "1" }), false)
    assert.equal(isTimeclockGpsPurgeEnabled({ TIMECLOCK_GPS_PURGE_ENABLED: "TRUE" }), false)
    assert.equal(isTimeclockGpsPurgeEnabled({ TIMECLOCK_GPS_PURGE_ENABLED: "true" }), true)
  })

  it("efface seulement les coordonnées, sur les deux tables, âge calculé par la base à 2 mois", async () => {
    const { db, sql } = fakeDb()
    const r = await purgeExpiredTimeclockPositions(db)
    assert.deepEqual(r, { eventsCleared: 3, checkInsCleared: 2, checkOutsCleared: 1 })
    assert.equal(TIMECLOCK_GPS_RETENTION_MONTHS, 2)
    assert.equal(sql.length, 3)
    for (const q of sql) {
      assert.match(q, /^\s*UPDATE "(timeclock_events|timeclocks)" SET/)
      assert.doesNotMatch(q, /\bDELETE\b|\bTRUNCATE\b/i)
      assert.match(q, /now\(\) AT TIME ZONE 'UTC'\) - make_interval\(months => \?::int\)/)
      assert.match(q, /IS NOT NULL/)
    }
    assert.match(sql[0], /SET "lat" = NULL, "lng" = NULL[\s\S]*"at" </)
    assert.match(sql[1], /SET "checkInLat" = NULL, "checkInLng" = NULL/)
    assert.match(sql[2], /SET "checkOutLat" = NULL, "checkOutLng" = NULL/)
    // Les heures ne sont jamais touchées.
    for (const q of sql) assert.doesNotMatch(q.split("WHERE")[0], /"at"|checkInAt|checkOutAt/)
  })

  describe("route du cron", () => {
    const prev = process.env.CRON_SECRET
    it("refuse sans le secret du cron", async () => {
      process.env.CRON_SECRET = "s3cret"
      const { db, sql } = fakeDb()
      const res = await GET(req(), undefined, { db, env: { TIMECLOCK_GPS_PURGE_ENABLED: "true" } })
      assert.equal(res.status, 401)
      assert.equal(sql.length, 0)
    })
    it("drapeau éteint : ne touche à rien", async () => {
      process.env.CRON_SECRET = "s3cret"
      const { db, sql } = fakeDb()
      const res = await GET(req("Bearer s3cret"), undefined, { db, env: {} })
      assert.equal(res.status, 200)
      assert.deepEqual(await res.json(), { status: "SKIPPED", reason: "DISABLED" })
      assert.equal(sql.length, 0)
    })
    it("drapeau allumé : efface et renvoie les compteurs", async () => {
      process.env.CRON_SECRET = "s3cret"
      const { db, sql } = fakeDb([5, 0, 0])
      const res = await GET(req("Bearer s3cret"), undefined, { db, env: { TIMECLOCK_GPS_PURGE_ENABLED: "true" } })
      assert.equal(res.status, 200)
      assert.deepEqual(await res.json(), { status: "SUCCESS", eventsCleared: 5, checkInsCleared: 0, checkOutsCleared: 0 })
      assert.equal(sql.length, 3)
      process.env.CRON_SECRET = prev
    })
  })

  it("planifié une fois par jour dans vercel.json", () => {
    const vercel = JSON.parse(readFileSync("vercel.json", "utf8")) as { crons: Array<{ path: string; schedule: string }> }
    const entries = vercel.crons.filter((c) => c.path === "/api/cron/timeclock-gps-retention")
    assert.equal(entries.length, 1)
    assert.match(entries[0].schedule, /^\d+ \d+ \* \* \*$/)
  })
})
