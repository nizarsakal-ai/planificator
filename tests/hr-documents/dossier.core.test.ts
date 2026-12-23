import assert from "node:assert/strict"
import { test } from "node:test"
import { buildDossier, dossierCounters, parseExpiryDate, requiredPieces, type DossierDoc } from "../../src/lib/hr-documents/dossier.core"

let n = 0
const doc = (category: string, over: Partial<DossierDoc> = {}): DossierDoc =>
  ({ id: `d${++n}`, category, status: "PUBLISHED", title: category, period: "2026-10", expiresAt: null, createdAt: `2026-10-0${(n % 9) + 1}T00:00:00Z`, ...over })
const TODAY = "2026-12-17"

test("pièces obligatoires : le permis seulement pour un chauffeur", () => {
  assert.equal(requiredPieces("Technicien monteur").length, 6)
  assert.ok(!requiredPieces("Chef d'équipe").some((p) => p.key === "DRIVING_LICENSE"))
  assert.ok(requiredPieces("Chauffeur-monteur").some((p) => p.key === "DRIVING_LICENSE"))
  assert.equal(requiredPieces(null).length, 6)
})

test("dossier vide : tout manque, rien n'expire", () => {
  const d = buildDossier({ jobTitle: "Monteur", docs: [], today: TODAY })
  assert.equal(d.required, 6)
  assert.equal(d.received, 0)
  assert.equal(d.next, null)
  assert.ok(d.pieces.every((p) => p.status === "MISSING"))
  assert.ok(d.alerts.includes("Manque : RIB"))
})

test("pièces reçues, dates connues ou non, expirées ou bientôt", () => {
  const d = buildDossier({ jobTitle: "Monteur", today: TODAY, docs: [
    doc("ID_CARD", { expiresAt: "2031-11-01" }),
    doc("SOCIAL_SECURITY"),
    doc("BANK_DETAILS", { status: "READY" }),            // en attente de vérification : compte comme reçue
    doc("PROOF_OF_ADDRESS", { status: "BLOCKED" }),      // bloquée : ne compte pas
    doc("CONTRACT"),
    doc("MEDICAL_VISIT", { expiresAt: "2026-12-29" }),   // dans 12 jours
    doc("QUALIFICATION", { expiresAt: "2026-12-01" }),   // habilitation suivie, expirée
  ] })
  const by = Object.fromEntries(d.pieces.map((p) => [p.key, p]))
  assert.equal(by.IDENTITY.status, "OK")
  assert.equal(by.BANK_DETAILS.status, "OK")
  assert.equal(by.PROOF_OF_ADDRESS.status, "MISSING")
  assert.equal(by.MEDICAL_VISIT.status, "EXPIRING")
  assert.equal(by.MEDICAL_VISIT.daysLeft, 12)
  assert.equal(by.QUALIFICATION.status, "EXPIRED")
  assert.equal(by.QUALIFICATION.required, false)
  assert.equal(d.required, 6)
  assert.equal(d.received, 5)
  assert.deepEqual(d.next, { label: "Habilitations (CACES…)", date: "2026-12-01", daysLeft: -16, status: "EXPIRED" })
  assert.deepEqual(d.alerts, ["Visite médicale : expire dans 12 j", "À renouveler : Habilitations (CACES…)", "Manque : Justificatif de domicile"])
})

test("pièce qui expire sans date connue : reçue, date à saisir ; titre de séjour le plus durable retenu", () => {
  const d = buildDossier({ jobTitle: "Monteur", today: TODAY, docs: [
    doc("RESIDENCE_PERMIT", { expiresAt: "2026-12-10" }),
    doc("RESIDENCE_PERMIT", { expiresAt: "2027-12-10" }),
    doc("MEDICAL_VISIT"),
  ] })
  const by = Object.fromEntries(d.pieces.map((p) => [p.key, p]))
  assert.equal(by.IDENTITY.status, "OK")
  assert.equal(by.IDENTITY.doc?.expiresAt, "2027-12-10")
  assert.equal(by.MEDICAL_VISIT.status, "NO_DATE")
  assert.equal(d.received, 2)
})

test("une pièce expirée ne compte pas comme reçue", () => {
  const d = buildDossier({ jobTitle: "Monteur", today: TODAY, docs: [doc("ID_CARD", { expiresAt: "2026-12-16" })] })
  assert.equal(d.pieces[0].status, "EXPIRED")
  assert.equal(d.received, 0)
})

test("pièce renouvelée sans date : la nouvelle est proposée, l'ancienne reste signalée jusqu'à la date", () => {
  const old = doc("QUALIFICATION", { expiresAt: "2024-03-24", createdAt: "2026-11-17T00:00:00Z" })
  const fresh = doc("QUALIFICATION", { status: "RECEIVED", createdAt: "2026-12-20T00:00:00Z" })
  const of = (...docs: DossierDoc[]) => { const d = buildDossier({ jobTitle: "Monteur", today: TODAY, docs }); return { d, p: d.pieces.find((x) => x.key === "QUALIFICATION")! } }
  const before = of(old, fresh)
  assert.equal(before.p.status, "EXPIRED")
  assert.equal(before.p.doc?.id, old.id)
  assert.equal(before.p.renewal?.id, fresh.id)
  assert.ok(before.d.alerts.includes("Nouvelle pièce reçue, date de fin à saisir : Habilitations (CACES…)"))
  assert.ok(!before.d.alerts.some((a) => a.startsWith("À renouveler")))
  const after = of(old, { ...fresh, expiresAt: "2029-01-22" })
  assert.equal(after.p.status, "OK")
  assert.equal(after.p.doc?.id, fresh.id)
  assert.equal(after.p.renewal, null)
})

test("pas de renouvellement proposé : pièce encore valable, ou pièce sans date plus ancienne, ou envoi bloqué", () => {
  const renewal = (...docs: DossierDoc[]) => buildDossier({ jobTitle: "Monteur", today: TODAY, docs }).pieces.find((x) => x.key === "QUALIFICATION")!.renewal
  const at = (createdAt: string, over: Partial<DossierDoc> = {}) => doc("QUALIFICATION", { createdAt, ...over })
  assert.equal(renewal(at("2026-11-17T00:00:00Z", { expiresAt: "2030-01-01" }), at("2026-12-01T00:00:00Z")), null)
  assert.equal(renewal(at("2026-11-17T00:00:00Z", { expiresAt: "2024-01-01" }), at("2026-10-01T00:00:00Z")), null)
  assert.equal(renewal(at("2026-11-17T00:00:00Z", { expiresAt: "2024-01-01" }), at("2026-12-01T00:00:00Z", { status: "BLOCKED" })), null)
})

test("compteurs de la liste", () => {
  const full = ["ID_CARD", "SOCIAL_SECURITY", "BANK_DETAILS", "PROOF_OF_ADDRESS", "CONTRACT"].map((c) => doc(c, c === "ID_CARD" ? { expiresAt: "2030-01-01" } : {}))
  const a = buildDossier({ jobTitle: "Monteur", today: TODAY, docs: [...full, doc("MEDICAL_VISIT", { expiresAt: "2030-01-01" })] })
  const b = buildDossier({ jobTitle: "Monteur", today: TODAY, docs: [...full, doc("MEDICAL_VISIT", { expiresAt: "2027-01-05" })] })
  const c = buildDossier({ jobTitle: "Monteur", today: TODAY, docs: [] })
  assert.deepEqual(dossierCounters([a, b, c]), { incomplete: 1, expiring: 1, expired: 0 })
})

test("date d'expiration saisie : calendrier réel seulement", () => {
  assert.equal(parseExpiryDate("2027-02-28"), "2027-02-28")
  assert.equal(parseExpiryDate("2027-02-30"), null)
  assert.equal(parseExpiryDate("28/02/2027"), null)
  assert.equal(parseExpiryDate(""), null)
})

import { pieceRequestBody, requestedPiece } from "../../src/lib/hr-documents/dossier.core"

test("demande de pièce : le texte envoyé est relu côté salarié", () => {
  assert.deepEqual(requestedPiece(pieceRequestBody("RIB")), { label: "RIB", category: "BANK_DETAILS" })
  assert.deepEqual(requestedPiece(pieceRequestBody("Identité ou titre de séjour")), { label: "Identité ou titre de séjour", category: null })
  assert.deepEqual(requestedPiece(pieceRequestBody("Permis de conduire")), { label: "Permis de conduire", category: "DRIVING_LICENSE" })
  assert.equal(requestedPiece("Pouvez-vous m'envoyer votre RIB ?"), null)
  assert.equal(requestedPiece(pieceRequestBody("Pièce inconnue")), null)
})
