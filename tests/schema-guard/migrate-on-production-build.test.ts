/**
 * Garde de schéma du build de production (scripts/migrate-on-production-build.mjs) : décisions et URL, sans base.
 */
import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { describeTarget, migrationUrl, shouldMigrate } from "../../scripts/migrate-on-production-build.mjs"

describe("garde de schéma du build de production", () => {
  it("ne vérifie qu'en production, et jamais avec SKIP_BUILD_MIGRATIONS=1", () => {
    assert.equal(shouldMigrate({ VERCEL_ENV: "production" }).run, true)
    assert.equal(shouldMigrate({ VERCEL_ENV: "preview" }).run, false)
    assert.equal(shouldMigrate({}).run, false)
    assert.equal(shouldMigrate({ VERCEL_ENV: "production", SKIP_BUILD_MIGRATIONS: "1" }).run, false)
  })

  it("URL : DIRECT_URL prioritaire, sinon DATABASE_URL sans « -pooler » ni pgbouncer", () => {
    assert.equal(migrationUrl({ DIRECT_URL: "postgresql://u:p@h-pooler.x/db", DATABASE_URL: "postgresql://u:p@o/db" }), "postgresql://u:p@h-pooler.x/db")
    const u = new URL(migrationUrl({ DATABASE_URL: "postgresql://u:p@ep-1-pooler.eu.neon.tech/neondb?sslmode=require&pgbouncer=true" }))
    assert.equal(u.hostname, "ep-1.eu.neon.tech")
    assert.equal(u.searchParams.get("pgbouncer"), null)
    assert.equal(u.searchParams.get("sslmode"), "require")
  })

  it("URL absente, illisible ou d'un autre protocole : erreur explicite", () => {
    assert.throws(() => migrationUrl({}), /Aucune URL/)
    assert.throws(() => migrationUrl({ DATABASE_URL: "pas une url" }), /illisible/)
    assert.throws(() => migrationUrl({ DATABASE_URL: "mysql://u:p@h/db" }), /protocole/)
  })

  it("journal : hôte et base seulement, jamais l'identifiant ni le mot de passe", () => {
    const d = describeTarget("postgresql://user:secret@ep-1.eu.neon.tech/neondb")
    assert.equal(d, "ep-1.eu.neon.tech/neondb")
    assert.ok(!d.includes("secret") && !d.includes("user"))
  })
})
