/**
 * RGPD : suppression des procès-verbaux de réception et des réserves 10 ans après la réception. Données synthétiques.
 */
process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test"

import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import {
  isReceptionPvPurgeEnabled, purgeExpiredReceptionReports, RECEPTION_PV_PURGE_BATCH, RECEPTION_PV_RETENTION_YEARS, type ReceptionRetentionDb,
} from "@/lib/reserves/reception-retention"
import { GET } from "@/app/api/cron/reception-reports-retention/route"

const flat = (q: string) => q.replace(/\s+/g, " ").trim()
type Ws = { companyId: string; worksiteId: string }

function fakeDb(pages: Ws[][], counts = [2, 3, 4, 1]) {
  const queries: string[] = []
  const txs: string[][] = []
  const queue = [...pages]
  const db = {
    $queryRaw: (async (s: TemplateStringsArray) => { queries.push(flat(s.join("?"))); return queue.shift() ?? [] }) as never,
    $transaction: async <T>(fn: (tx: never) => Promise<T>) => {
      const sql: string[] = []
      txs.push(sql)
      let i = 0
      return fn({
        $queryRaw: async (s: TemplateStringsArray) => { sql.push(flat(s.join("?"))); return [] },
        $executeRaw: async (s: TemplateStringsArray) => { sql.push(flat(s.join("?"))); return counts[i++] ?? 0 },
      } as never)
    },
  } as unknown as ReceptionRetentionDb
  return { db, queries, txs }
}
const FLAG = { RECEPTION_PV_PURGE_ENABLED: "true" }
const req = (auth?: string) => new Request("https://x/api/cron/reception-reports-retention", { headers: auth ? { authorization: auth } : {} })

describe("procès-verbaux de réception et réserves : 10 ans après la réception", () => {
  it("drapeau : seule la valeur exacte \"true\" active", () => {
    assert.equal(isReceptionPvPurgeEnabled({}), false)
    assert.equal(isReceptionPvPurgeEnabled({ RECEPTION_PV_PURGE_ENABLED: "on" }), false)
    assert.equal(isReceptionPvPurgeEnabled(FLAG), true)
  })
  it("sélection : dernière réception de plus de 10 ans et aucune réserve récente, horloge de la base", async () => {
    const { db, queries } = fakeDb([[]])
    await purgeExpiredReceptionReports(db)
    assert.equal(RECEPTION_PV_RETENTION_YEARS, 10)
    assert.match(queries[0], /HAVING max\(p\."receptionDate"\) < \(\(now\(\) AT TIME ZONE 'UTC'\) - make_interval\(years => \?::int\)\)::date/)
    assert.match(queries[0], /GREATEST\(w\."createdAt", w\."liftedAt", w\."cancelledAt"\) >= \(now\(\) AT TIME ZONE 'UTC'\) - make_interval\(years => \?::int\)/)
    assert.match(queries[0], /\(p\."companyId", p\."worksiteId"\) > \(\?, \?\)/)
  })
  it("une transaction par chantier : annonce la purge, puis liens, photos, réserves, procès-verbaux", async () => {
    const { db, txs } = fakeDb([[{ companyId: "c1", worksiteId: "w1" }]])
    const s = await purgeExpiredReceptionReports(db)
    assert.deepEqual(s, { worksitesProcessed: 1, reserveLinksDeleted: 2, reserveFilesDeleted: 3, reservesDeleted: 4, reportsDeleted: 1, complete: true })
    assert.equal(txs.length, 1)
    assert.equal(txs[0][0], "SELECT set_config('planificator.retention_purge', 'on', true)")
    assert.deepEqual(txs[0].slice(1).map((q) => /^DELETE FROM "(\w+)"/.exec(q)?.[1]), ["reception_report_reserves", "worksite_reserve_files", "worksite_reserves", "reception_reports"])
    for (const q of txs[0]) assert.doesNotMatch(q, /"worksites"|"documents"|"invoices"|"quotes"|UPDATE /)
  })
  it("par lots avec un curseur ; plafond signalé", async () => {
    const page = Array.from({ length: RECEPTION_PV_PURGE_BATCH }, (_, i) => ({ companyId: "c1", worksiteId: `w${String(i).padStart(3, "0")}` }))
    const { db, queries, txs } = fakeDb([page, [{ companyId: "c2", worksiteId: "x" }]])
    const s = await purgeExpiredReceptionReports(db)
    assert.equal(s.worksitesProcessed, RECEPTION_PV_PURGE_BATCH + 1); assert.equal(txs.length, RECEPTION_PV_PURGE_BATCH + 1)
    assert.equal(queries.length, 2); assert.equal(s.complete, true)
    const many = fakeDb(Array(20).fill(page))
    assert.equal((await purgeExpiredReceptionReports(many.db)).complete, false)
  })
  it("route : refus sans secret, rien si éteint, compteurs si allumé", async () => {
    const prev = process.env.CRON_SECRET
    process.env.CRON_SECRET = "s3cret"
    try {
      const a = fakeDb([]); assert.equal((await GET(req(), undefined, { db: a.db, env: FLAG })).status, 401); assert.equal(a.queries.length, 0)
      const b = fakeDb([]); const off = await GET(req("Bearer s3cret"), undefined, { db: b.db, env: {} })
      assert.deepEqual(await off.json(), { status: "SKIPPED", reason: "DISABLED" }); assert.equal(b.queries.length, 0)
      const c = fakeDb([[]]); const on = await GET(req("Bearer s3cret"), undefined, { db: c.db, env: FLAG })
      assert.deepEqual(await on.json(), { status: "SUCCESS", worksitesProcessed: 0, reportsDeleted: 0, reserveLinksDeleted: 0, reservesDeleted: 0, reserveFilesDeleted: 0, complete: true })
    } finally { process.env.CRON_SECRET = prev }
  })
  it("planifié une fois par jour dans vercel.json", () => {
    const v = JSON.parse(readFileSync("vercel.json", "utf8")) as { crons: Array<{ path: string; schedule: string }> }
    const e = v.crons.filter((x) => x.path === "/api/cron/reception-reports-retention")
    assert.equal(e.length, 1); assert.match(e[0].schedule, /^\d+ \d+ \* \* \*$/)
  })
  it("migration : seule la suppression ligne à ligne annoncée et revérifiée par la base est permise", () => {
    const sql = readFileSync("prisma/migrations/20261231090000_reception_retention_purge/migration.sql", "utf8")
    assert.match(sql, /CREATE FUNCTION reception_retention_expired\(p_company TEXT, p_worksite TEXT\)/)
    assert.match(sql, /interval '10 years'/)
    assert.match(sql, /TG_OP = 'DELETE' AND TG_LEVEL = 'ROW' AND current_setting\('planificator\.retention_purge', true\) = 'on'/)
    assert.match(sql, /RAISE EXCEPTION 'reception history immutable'/)
    assert.match(sql, /RAISE EXCEPTION 'worksite reserve cannot be deleted'/)
    assert.match(sql, /RAISE EXCEPTION 'closed worksite reserve immutable'/)
    assert.doesNotMatch(sql, /DROP TRIGGER|DROP TABLE|ALTER TABLE|DELETE FROM|UPDATE "/)
    const runbook = readFileSync("docs/runbooks/neon-20261231090000_reception_retention_purge.sql", "utf8")
    assert.ok(runbook.includes(createHash("sha256").update(sql).digest("hex")), "checksum du runbook = SHA-256 du fichier de migration")
    assert.match(runbook, /current_database\(\) <> 'neondb'/)
    assert.match(runbook, /déjà appliquée/)
  })
})
