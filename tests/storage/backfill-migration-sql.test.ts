/**
 * Migration 20261224090000_file_storage_relocation — contrat du SQL, sans connexion : les deux déclencheurs sont repris
 * mot pour mot, à la seule exception de la relocalisation Cloudinary → OVH. Le rejeu réel est couvert par
 * tests/storage/backfill.pg.test.ts (base PostgreSQL jetable en CI).
 */
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

const NAME = "20261224090000_file_storage_relocation"
const sql = readFileSync(`prisma/migrations/${NAME}/migration.sql`, "utf8")
const strip = (text: string) => text.split("\n").filter(line => !line.trim().startsWith("--")).join("\n")
const flat = (text: string) => strip(text).replace(/\s+/g, " ").trim()
const executable = strip(sql)

function versionGuard(text: string): string {
  const start = text.indexOf(`FUNCTION "vehicle_documents_v3_guard_version"()`)
  return flat(text.slice(start, text.indexOf("$fn$;", start)))
}
function importGuard(text: string): string {
  const start = text.indexOf("FUNCTION vehicle_import_immutable_source()")
  return flat(text.slice(start, text.indexOf("END $$;", start)))
}

describe("migration de relocalisation des fichiers", () => {
  it("aucune donnée modifiée, aucune table ni colonne supprimée ; garde sur les déclencheurs d'origine", () => {
    assert.doesNotMatch(executable, /\b(?:INSERT\s+INTO|UPDATE\s+"|DELETE\s+FROM|TRUNCATE|DROP\s+TABLE|DROP\s+COLUMN|DROP\s+TRIGGER|ALTER\s+TABLE)\b/i)
    assert.match(executable, /tgname = 'vehicle_document_versions_v3_guard'/)
    assert.match(executable, /tgname = 'vehicle_import_immutable_source'/)
    assert.equal((executable.match(/CREATE OR REPLACE FUNCTION/g) ?? []).length, 2)
  })

  it("versions de pièces véhicule : seul 'cloudinary' → 'ovh-s3' est ajouté, le reste est identique à l'original", () => {
    const original = versionGuard(readFileSync("prisma/migrations/20261025120000_vehicles_v3_documents/migration.sql", "utf8"))
    const updated = versionGuard(executable)
    const exception = `CASE WHEN OLD."storageProvider" = 'cloudinary' AND NEW."storageProvider" = 'ovh-s3' THEN OLD."storageProvider" ELSE NEW."storageProvider" END,`
    assert.ok(updated.includes(exception))
    assert.equal(updated.replace(exception, `NEW."storageProvider",`), original)
  })

  it("sources d'import : seule la relocalisation « <clé> » → « ovh-s3:<clé> » est ajoutée, le reste est identique", () => {
    const original = importGuard(readFileSync("prisma/migrations/20261024190200_vehicle_import_state_machine/migration.sql", "utf8"))
    const updated = importGuard(executable)
    const declare = `DECLARE relocated "vehicle_address_imports"%ROWTYPE; `
    const exception = `relocated := OLD; relocated."storageId" := NEW."storageId"; IF left(OLD."storageId", 7) = 'ovh-s3:' OR NEW."storageId" IS DISTINCT FROM ('ovh-s3:' || OLD."storageId") OR NEW IS DISTINCT FROM relocated THEN RAISE EXCEPTION 'same-state import mutation forbidden' USING ERRCODE='23514'; END IF; `
    assert.ok(updated.includes(declare) && updated.includes(exception))
    const restored = updated.replace(declare, "").replace(exception, "RAISE EXCEPTION 'same-state import mutation forbidden' USING ERRCODE='23514'; ")
    assert.equal(restored, original)
  })

  it("script Neon : tout-ou-rien, base vérifiée, corps identique à la migration, checksum = SHA-256 du fichier", () => {
    const runbook = readFileSync(`docs/runbooks/neon-${NAME}.sql`, "utf8")
    assert.match(runbook, /^BEGIN;$/m)
    assert.match(runbook, /^COMMIT;$/m)
    assert.match(runbook, /current_database\(\) <> 'neondb'/)
    assert.match(runbook, /20261223090000_vehicle_documents_ovh_storage/, "migration précédente exigée")
    assert.ok(runbook.includes(strip(sql).trim()), "corps de migration repris tel quel")
    const checksum = createHash("sha256").update(sql).digest("hex")
    assert.ok(runbook.includes(`'${checksum}'`), "checksum Prisma")
  })
})
