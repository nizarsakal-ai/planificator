/**
 * Suppression d'un chantier refusée par la base (P2003) : le motif affiché est celui de la contrainte violée.
 * Incident prod du 15/12/2026 : un chantier portant des photos de camion affichait « Ce chantier a des factures ».
 */
import assert from "node:assert/strict"
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, it } from "node:test"
import { WORKSITE_HAS_INVOICES_MESSAGE, WORKSITE_RESTRICT_LABELS, worksiteDeletionRefusal } from "@/lib/chantiers/worksite-deletion"

const p2003 = (field_name: unknown) => ({ code: "P2003", meta: { field_name } })

describe("motif de refus de suppression d'un chantier", () => {
  it("photos de camion : le motif n'est plus « factures »", () => {
    assert.equal(
      worksiteDeletionRefusal(p2003("worksite_truck_photos_worksiteId_companyId_fkey (index)")),
      "Ce chantier a des photos de camion : il ne peut pas être supprimé. Archivez-le plutôt.",
    )
  })
  it("factures : message inchangé ; factures importées distinguées", () => {
    assert.equal(worksiteDeletionRefusal(p2003("invoices_worksiteId_fkey (index)")), WORKSITE_HAS_INVOICES_MESSAGE)
    assert.equal(WORKSITE_HAS_INVOICES_MESSAGE, "Ce chantier a des factures : il ne peut pas être supprimé. Archivez-le plutôt.")
    assert.match(worksiteDeletionRefusal(p2003("imported_invoices_worksiteId_fkey (index)"))!, /des factures importées/)
  })
  it("nom sans suffixe, ou dans meta.constraint, reconnu", () => {
    assert.match(worksiteDeletionRefusal(p2003("worksite_reserves_worksiteId_companyId_fkey"))!, /des réserves/)
    assert.match(worksiteDeletionRefusal({ code: "P2003", meta: { constraint: ["delivery_notes_worksiteId_companyId_fkey"] } })!, /des bons de livraison/)
  })
  it("contrainte inconnue ou absente : motif générique, jamais « factures »", () => {
    for (const err of [p2003("quote_lines_quoteId_fkey (index)"), p2003(undefined), { code: "P2003" }]) {
      assert.equal(worksiteDeletionRefusal(err), "Ce chantier a des pièces conservées : il ne peut pas être supprimé. Archivez-le plutôt.")
    }
  })
  it("autre erreur : null (l'action la relance)", () => {
    for (const err of [null, undefined, "x", new Error("boom"), { code: "P2025" }]) assert.equal(worksiteDeletionRefusal(err), null)
  })
  it("garde : chaque clé ON DELETE RESTRICT vers worksites dans les migrations a un motif", () => {
    const dir = "prisma/migrations"
    const restrict = new Set<string>()
    for (const m of readdirSync(dir)) {
      let sql: string
      try { sql = readFileSync(join(dir, m, "migration.sql"), "utf8") } catch { continue }
      for (const [, name] of sql.matchAll(/CONSTRAINT "([^"]+)" FOREIGN KEY \([^)]*\) REFERENCES "worksites"\s*\([^)]*\)\s*ON DELETE (?:RESTRICT|NO ACTION)/g)) restrict.add(name)
    }
    assert.ok(restrict.size >= 15, `contraintes trouvées : ${restrict.size}`)
    const missing = [...restrict].filter((n) => !(n in WORKSITE_RESTRICT_LABELS))
    assert.deepEqual(missing, [], "ajouter un motif dans WORKSITE_RESTRICT_LABELS")
  })
})
