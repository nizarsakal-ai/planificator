import assert from "node:assert/strict"
import { test } from "node:test"
import { buildDossier, type DossierDoc } from "../../src/lib/hr-documents/dossier.core"
import { buildWeeklySummary, isEmptySummary, weeklySummaryHtml } from "../../src/lib/hr-documents/weekly-summary"

const doc = (category: string, expiresAt: string | null = null): DossierDoc => ({ id: category, category, status: "PUBLISHED", title: category, period: "2026-10", expiresAt, createdAt: "2026-10-01T00:00:00Z" })
const TODAY = "2026-12-21"

test("résumé du lundi : expirées, bientôt, incomplets, à vérifier ; texte échappé", () => {
  const full = ["SOCIAL_SECURITY", "BANK_DETAILS", "PROOF_OF_ADDRESS", "CONTRACT"].map((c) => doc(c))
  const s = buildWeeklySummary([
    { name: "Zoé <B>", dossier: buildDossier({ jobTitle: "Monteur", today: TODAY, docs: [...full, doc("ID_CARD", "2027-01-05"), doc("MEDICAL_VISIT", "2026-12-01")] }) },
    { name: "Adam A", dossier: buildDossier({ jobTitle: "Monteur", today: TODAY, docs: [] }) },
  ], 3)
  assert.deepEqual(s.expired, [{ employee: "Zoé <B>", text: "Visite médicale (expiré le 01/12/2026)" }])
  assert.deepEqual(s.expiring, [{ employee: "Zoé <B>", text: "Identité ou titre de séjour (expire le 05/01/2027)" }])
  assert.equal(s.incomplete[0].employee, "Adam A")
  assert.equal(s.incomplete.length, 1) // une pièce expirée est « à renouveler », pas « manquante »
  const { subject, html } = weeklySummaryHtml(s, "GALYA", "https://exemple.test")
  assert.equal(subject, "Résumé RH : 2 pièce(s) à renouveler")
  assert.ok(html.includes("Zoé &lt;B&gt;") && !html.includes("Zoé <B>"))
  assert.ok(html.includes("<strong>3</strong> document(s)"))
  assert.equal(isEmptySummary(buildWeeklySummary([], 0)), true)
})
