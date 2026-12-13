/**
 * RGPD : suppression des heures et pointages des salariés au-delà de 6 ans. Données synthétiques, aucune base.
 */
process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test"

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import {
  HR_HOURS_PURGE_BATCH, HR_HOURS_PURGE_MAX_BATCHES, HR_HOURS_RETENTION_YEARS, isHrHoursPurgeEnabled, purgeExpiredHrHours,
} from "@/lib/hr-hours/hr-hours-retention"
import { GET } from "@/app/api/cron/hr-hours-retention/route"

/** Faux client : renvoie, pour chaque instruction, le nombre suivant de la file (0 ensuite). */
function fakeDb(counts: number[] = []) {
  const sql: string[] = []
  const queue = [...counts]
  return { sql, db: { $executeRaw: (async (s: TemplateStringsArray) => { sql.push(s.join("?")); return queue.shift() ?? 0 }) as never } }
}
const req = (auth?: string) => new Request("https://x/api/cron/hr-hours-retention", { headers: auth ? { authorization: auth } : {} })
const FLAG = { HR_HOURS_PURGE_ENABLED: "true" }
const flat = (q: string) => q.replace(/\s+/g, " ").trim()

describe("purge des heures et pointages au-delà de 6 ans", () => {
  it("drapeau : seule la valeur exacte \"true\" active", () => {
    assert.equal(isHrHoursPurgeEnabled({}), false)
    assert.equal(isHrHoursPurgeEnabled({ HR_HOURS_PURGE_ENABLED: "TRUE" }), false)
    assert.equal(isHrHoursPurgeEnabled({ HR_HOURS_PURGE_ENABLED: "1" }), false)
    assert.equal(isHrHoursPurgeEnabled(FLAG), true)
  })
  it("trois tables, mois entiers, âge par la base, jamais un mois de pré-paie non clôturé", async () => {
    const { db, sql } = fakeDb([3, 2, 1])
    assert.deepEqual(await purgeExpiredHrHours(db), { eventsDeleted: 3, timeclocksDeleted: 2, attendanceDaysDeleted: 1, complete: true })
    assert.equal(HR_HOURS_RETENTION_YEARS, 6)
    assert.equal(sql.length, 3)
    const tables = sql.map((q) => /DELETE FROM "(\w+)"/.exec(q)?.[1])
    assert.deepEqual(tables, ["timeclock_events", "timeclocks", "attendance_days"])
    for (const q of sql.map(flat)) {
      assert.match(q, /< date_trunc\('month', \(now\(\) AT TIME ZONE 'UTC'\) - make_interval\(years => \?::int\)\)::date/)
      assert.match(q, /NOT EXISTS \( SELECT 1 FROM "payroll_periods" p WHERE p\."companyId" = \w\."companyId" AND p\."status"::text <> 'CLOSED'/)
      assert.match(q, /LIMIT \?::int/)
      // Jamais la paie, les absences, les contrats ni les salariés.
      assert.doesNotMatch(q, /DELETE FROM "(payroll_periods|payroll_manual_variables|absences|employee_contracts|employees)"/)
      assert.doesNotMatch(q, /UPDATE /)
    }
  })
  it("par lots : continue tant qu'un lot est plein, s'arrête au plafond et le signale", async () => {
    const full = fakeDb([HR_HOURS_PURGE_BATCH, HR_HOURS_PURGE_BATCH, 7])
    const r = await purgeExpiredHrHours(full.db)
    assert.equal(r.eventsDeleted, 2 * HR_HOURS_PURGE_BATCH + 7)
    assert.equal(r.complete, true)
    assert.equal(full.sql.length, 3 + 2) // 3 lots d'événements, puis 1 par autre table
    const capped = fakeDb(Array(HR_HOURS_PURGE_MAX_BATCHES).fill(HR_HOURS_PURGE_BATCH))
    const c = await purgeExpiredHrHours(capped.db)
    assert.equal(c.eventsDeleted, HR_HOURS_PURGE_MAX_BATCHES * HR_HOURS_PURGE_BATCH)
    assert.equal(c.complete, false)
  })
  it("route : refus sans secret, rien si éteint, compteurs si allumé", async () => {
    const prev = process.env.CRON_SECRET
    process.env.CRON_SECRET = "s3cret"
    try {
      const a = fakeDb(); assert.equal((await GET(req(), undefined, { db: a.db, env: FLAG })).status, 401); assert.equal(a.sql.length, 0)
      const w = fakeDb(); assert.equal((await GET(req("Bearer faux"), undefined, { db: w.db, env: FLAG })).status, 401); assert.equal(w.sql.length, 0)
      const b = fakeDb(); const off = await GET(req("Bearer s3cret"), undefined, { db: b.db, env: {} })
      assert.deepEqual(await off.json(), { status: "SKIPPED", reason: "DISABLED" }); assert.equal(b.sql.length, 0)
      const c = fakeDb([4, 0, 1]); const on = await GET(req("Bearer s3cret"), undefined, { db: c.db, env: FLAG })
      assert.deepEqual(await on.json(), { status: "SUCCESS", eventsDeleted: 4, timeclocksDeleted: 0, attendanceDaysDeleted: 1, complete: true })
    } finally { process.env.CRON_SECRET = prev }
  })
  it("planifié une fois par jour dans vercel.json", () => {
    const v = JSON.parse(readFileSync("vercel.json", "utf8")) as { crons: Array<{ path: string; schedule: string }> }
    const e = v.crons.filter((x) => x.path === "/api/cron/hr-hours-retention")
    assert.equal(e.length, 1); assert.match(e[0].schedule, /^\d+ \d+ \* \* \*$/)
  })
})
