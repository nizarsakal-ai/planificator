/**
 * Migration manuelle 20261223090000_vehicle_documents_ovh_storage — contrat du SQL, sans connexion.
 * Le rejeu réel est couvert par tests/vehicules/v3/v3-migration.pglite.test.ts et les suites PostgreSQL véhicules.
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

const sql = readFileSync("prisma/migrations/20261223090000_vehicle_documents_ovh_storage/migration.sql", "utf8")
const executable = sql.split("\n").filter(line => !line.trim().startsWith("--")).join("\n")
const original = readFileSync("prisma/migrations/20261025120000_vehicles_v3_documents/migration.sql", "utf8")

function checkBody(text: string): string {
  const start = text.indexOf('ADD CONSTRAINT "vehicle_document_versions_v3_values_check" CHECK (')
  const end = text.indexOf("\n    );", start) >= 0 ? text.indexOf("\n    );", start) : text.indexOf("\n  );", start)
  return text.slice(start, end).replace(/\s+/g, " ").trim()
}

describe("migration OVH des pièces véhicule", () => {
  it("transaction unique, délai de verrou, gardes et vérification finale", () => {
    assert.equal((executable.match(/\bBEGIN;/g) ?? []).length, 1)
    assert.equal((executable.match(/\bCOMMIT;/g) ?? []).length, 1)
    assert.match(executable, /SET LOCAL lock_timeout = '5s';/)
    assert.match(executable, /to_regclass\('"vehicle_document_versions"'\) IS NULL THEN\s+RAISE EXCEPTION/)
    assert.match(executable, /position\('ovh-s3' IN current_definition\) > 0 THEN[\s\S]*RETURN;/, "rejouable")
    assert.match(executable, /convalidated/)
  })

  it("seul le fournisseur change : le reste de la contrainte est identique à l'original", () => {
    const before = checkBody(original)
    const after = checkBody(executable)
    assert.ok(before.includes(`"storageProvider" = 'cloudinary'`))
    assert.ok(after.includes(`"storageProvider" IN ('cloudinary', 'ovh-s3')`))
    assert.equal(after.replace(`"storageProvider" IN ('cloudinary', 'ovh-s3')`, `"storageProvider" = 'cloudinary'`), before)
  })

  it("aucune donnée modifiée, aucune table supprimée", () => {
    assert.doesNotMatch(executable, /\b(?:INSERT\s+INTO|UPDATE\s+"|DELETE\s+FROM|TRUNCATE|DROP\s+TABLE|DROP\s+COLUMN)\b/i)
    assert.equal((executable.match(/DROP CONSTRAINT/g) ?? []).length, 1)
    assert.match(executable, /DROP CONSTRAINT "vehicle_document_versions_v3_values_check"/)
  })
})
