// Contre-épreuve SQL autonome. Le banc Prisma + Docker garde son propre verdict.
import { test } from "node:test"
import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { join } from "node:path"
import { readFileSync } from "node:fs"
import { cases, checkBookingMigration, history, position, root, target, type Scenario } from "./helpers/booking-identity-cases"

import { bookingTestUrl } from "./helpers/booking-identity-url"

const sql = (name: string) => readFileSync(join(root, name, "migration.sql"), "utf8")
for (const scenario of Object.keys(cases) as Scenario[]) {
  test(`SQL embarqué ${scenario} — ${cases[scenario]}`, async () => {
    const dir = process.env.V3_PGLITE_DIR
    assert.ok(dir, "V3_PGLITE_DIR requis")
    const load = createRequire(join(dir, "package.json"))
    const db = await load("@electric-sql/pglite").PGlite.create()
    try {
      assert.ok(position > 0)
      for (const name of history.slice(0, position)) await db.exec(sql(name))
      await checkBookingMigration({
        async execute(query) { await db.exec(query) },
        async lines(query) {
          const result = await db.query(query, [], { rowMode: "array" })
          return result.rows.map((row: unknown[]) => String(row[0]))
        },
        async migrate() {
          try { await db.exec(sql(target)) }
          catch (error) {
            await db.exec("ROLLBACK")
            throw error
          }
        },
        async resolveRollback() { /* Sans registre Prisma. L'état SQL vient d'être vérifié. */ },
      }, scenario)
      if (scenario !== "B") {
        for (const name of history.slice(position + 1)) await db.exec(sql(name))
        const r = await db.query('SELECT count(*)::int AS n FROM pending_accommodations WHERE "companyId" = $1', ["c_mig"])
        assert.equal(r.rows[0].n, scenario === "A" ? 3 : 4)
      }
    } finally { await db.close() }
  })
}

test("banc Docker : découpage du schéma sans modifier les sources", async () => {
  const { prepareHistory, dockerScenario } = await import("./helpers/booking-identity-docker")
  const { mkdtempSync, mkdirSync, rmSync, readdirSync } = await import("node:fs")
  const { tmpdir } = await import("node:os")
  const dir = mkdtempSync(join(tmpdir(), "booking-test-"))
  const paths = join(dir, "migrations")
  try {
    mkdirSync(paths)
    prepareHistory(dir, history.slice(0, position))
    assert.deepEqual(readdirSync(paths).sort(), history.slice(0, position))
    prepareHistory(dir, [target])
    assert.equal(readFileSync(join(paths, target, "migration.sql"), "utf8"), sql(target))
    prepareHistory(dir, history.slice(position + 1))
    assert.deepEqual(readdirSync(paths).sort(), history)
    for (const name of history) assert.equal(readFileSync(join(paths, name, "migration.sql"), "utf8"), sql(name))
    assert.throws(() => prepareHistory(dir, ["../invalide"]))
    if (!process.env.BOOKING_IDENTITY_MIGRATION_PG) await assert.rejects(() => dockerScenario("A"), assert.AssertionError)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test("Booking refuse les cibles distantes, ambiguës et les options de redirection", () => {
  const local = "postgresql://test@127.0.0.1:5432/planificator_test"
  assert.equal(bookingTestUrl({ TEST_ACQUISITION_DATABASE_URL: local }), local)
  assert.equal(bookingTestUrl({}), undefined)
  for (const invalid of [
    local.replace("127.0.0.1", "db.example.invalid"), local.replace("planificator_test", "production_test"),
    local.replace("planificator_test", "contest"), local + "?host=example.invalid", local + "#ignored",
    local.replace(":5432", ""), local.replace("127.0.0.1", "localhost"), local.replace("planificator_test", "postgres"),
  ]) {
    const env = { TEST_ACQUISITION_DATABASE_URL: invalid }
    assert.throws(() => bookingTestUrl(env))
    assert.equal(bookingTestUrl({ ...env, BOOKING_IDENTITY_MIGRATION_PG: "1" }), undefined)
  }
})
