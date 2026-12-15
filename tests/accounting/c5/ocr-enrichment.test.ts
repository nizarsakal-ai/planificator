// Compléments de l'OCR fournisseurs (SPEC-BILLING-C5 §3.6 bis) : TVA d'une pièce TTC seul, SIRET par l'annuaire des entreprises.
import { test } from "node:test"
import assert from "node:assert/strict"
import { parseOcrPayload, type OcrExtraction } from "../../../src/lib/accounting/c5/ocr-provider"
import { completeAmountsFromTtc, createSireneLookup, describeSireneDecision, sireneQueries, enrichSupplierExtraction, enrichWithSirene, isSireneLookupEnabled, parseSireneResponse } from "../../../src/lib/accounting/c5/ocr-enrichment"
import { describeOcrAdjustments } from "../../../src/lib/accounting/c5/supplier-classification"
import { supplierOcrMetadata } from "../../../src/lib/supplier-intake/ocr-metadata"
import { parseSupplierForm } from "../../../src/lib/supplier-intake/input"

const base: OcrExtraction = {
  supplier: "Le Bistrot du Port", siret: null, invoiceNumber: "T-12", date: "2026-11-30", totalHTCents: null, vatCents: null, totalTTCCents: BigInt(4800),
  vatRateBp: null, category: "restauration", confidence: { amountTTC: 0.9 }, amountsAdjusted: false, rawText: "", postalCode: "13002",
}
const etab = (siret: string, cp: string, extra: Record<string, unknown> = {}) => ({ siret, adresse: `1 QUAI DU PORT ${cp} MARSEILLE`, code_postal: cp, libelle_commune: "MARSEILLE", etat_administratif: "A", liste_enseignes: ["LE BISTROT DU PORT"], ...extra })
const response = (...etabs: unknown[]) => ({ results: [{ nom_complet: "SARL DUPONT", nom_raison_sociale: "SARL DUPONT", siege: etabs[0], matching_etablissements: etabs }], total_results: 1 })

test("ticket de restaurant « 48 € TTC » sans détail : HT et TVA calculés à 10 %, signalés comme estimés", () => {
  const r = completeAmountsFromTtc(base)
  assert.equal(r.totalHTCents, BigInt(4364)); assert.equal(r.vatCents, BigInt(436)); assert.equal(r.totalTTCCents, BigInt(4800))
  assert.equal(r.totalHTCents! + r.vatCents!, r.totalTTCCents)
  assert.equal(r.vatRateBp, 1000); assert.equal(r.amountsAdjusted, true)
  assert.deepEqual(r.estimated, ["amounts", "vatRate"])
  assert.equal(r.confidence.amountHT, 0.5); assert.equal(r.confidence.vatAmount, 0.5); assert.equal(r.confidence.vatRate, 0.5); assert.equal(r.confidence.amountTTC, 0.9)
})

test("taux imprimé sur la pièce : il prime sur le taux par défaut, quelle que soit la catégorie", () => {
  const r = completeAmountsFromTtc({ ...base, category: "carburant", vatRateBp: 2000, totalTTCCents: BigInt(6000) })
  assert.equal(r.totalHTCents, BigInt(5000)); assert.equal(r.vatCents, BigInt(1000)); assert.equal(r.vatRateBp, 2000)
  assert.deepEqual(r.estimated, ["amounts"])
  const resto20 = completeAmountsFromTtc({ ...base, vatRateBp: 2000 })
  assert.equal(resto20.totalHTCents, BigInt(4000)); assert.deepEqual(resto20.estimated, ["amounts"])
})

test("aucune déduction hors restauration sans taux, ni quand un HT ou une TVA est déjà lu", () => {
  for (const category of ["carburant", "peage", "marchandises", "autre", null]) assert.deepEqual(completeAmountsFromTtc({ ...base, category }), { ...base, category })
  const read = { ...base, totalHTCents: BigInt(4000), vatCents: BigInt(800) }
  assert.equal(completeAmountsFromTtc(read), read)
  const htOnly = { ...base, totalHTCents: BigInt(4000) }
  assert.equal(completeAmountsFromTtc(htOnly), htOnly)
  const noTtc = { ...base, totalTTCCents: null }
  assert.equal(completeAmountsFromTtc(noTtc), noTtc)
})

test("arrondi au centime : HT + TVA = TTC pour tout montant", () => {
  for (let cents = 1; cents <= 3000; cents += 7) {
    const r = completeAmountsFromTtc({ ...base, totalTTCCents: BigInt(cents) })
    assert.equal(r.totalHTCents! + r.vatCents!, BigInt(cents))
    assert.ok(r.vatCents! >= BigInt(0))
  }
})

test("parseOcrPayload lit le code postal et ne calcule rien à partir du TTC seul", () => {
  const r = parseOcrPayload(JSON.stringify({ supplier: "Le Bistrot du Port", postalCode: "13002", amountTTC: 48, supplierType: "restauration" }))
  assert.equal(r.postalCode, "13002"); assert.equal(r.totalHTCents, null); assert.equal(r.vatCents, null); assert.equal(r.totalTTCCents, BigInt(4800))
  assert.equal(parseOcrPayload(JSON.stringify({ postalCode: 6000 })).postalCode, "06000")
  for (const bad of [null, "", "ABCDE", "750091", "75"]) assert.equal(parseOcrPayload(JSON.stringify({ postalCode: bad })).postalCode, null)
  assert.equal(parseOcrPayload("{}").postalCode, null)
})

test("annuaire : seuls les établissements actifs, au bon code postal et au SIRET valide sont retenus", () => {
  const raw = response(etab("12345678900011", "13002"), etab("12345678900029", "13002", { etat_administratif: "F" }), etab("12345678900037", "75001"), etab("123", "13002"), etab("12345678900011", "13002"))
  assert.deepEqual(parseSireneResponse(raw, "13002"), [{ siret: "12345678900011", name: "LE BISTROT DU PORT", address: "1 QUAI DU PORT 13002 MARSEILLE" }])
  assert.equal(parseSireneResponse(raw, null).length, 2)
  for (const bad of [null, "texte", {}, { results: "x" }, { results: [{ siege: 3 }] }]) assert.deepEqual(parseSireneResponse(bad, null), [])
  const noEnseigne = { results: [{ nom_complet: "SARL DUPONT", siege: { siret: "12345678900011", code_postal: "13002", libelle_commune: "MARSEILLE" } }] }
  assert.deepEqual(parseSireneResponse(noEnseigne, "13002"), [{ siret: "12345678900011", name: "SARL DUPONT", address: "13002 MARSEILLE" }])
})

test("annuaire : cinq propositions au plus", () => {
  const many = response(...Array.from({ length: 9 }, (_, i) => etab(`1234567890001${i}`, "13002")))
  assert.equal(parseSireneResponse(many, "13002").length, 5)
})

test("SIRET rempli d'office seulement si un seul établissement répond au code postal lu", async () => {
  const one = await enrichWithSirene(base, async () => [{ siret: "12345678900011", name: "LE BISTROT DU PORT", address: "x" }])
  assert.equal(one.siret, "12345678900011"); assert.deepEqual(one.estimated, ["siret"]); assert.equal(one.confidence.siret, 0.5); assert.equal(one.siretCandidates, undefined)
  const two = await enrichWithSirene(base, async () => [{ siret: "12345678900011", name: "a", address: "" }, { siret: "12345678900029", name: "b", address: "" }])
  assert.equal(two.siret, null); assert.equal(two.siretCandidates?.length, 2); assert.equal(two.estimated, undefined)
  const noPostal = await enrichWithSirene({ ...base, postalCode: null }, async () => [{ siret: "12345678900011", name: "a", address: "" }])
  assert.equal(noPostal.siret, null); assert.equal(noPostal.siretCandidates?.length, 1)
})

test("SIRET lu sur la pièce ou fournisseur illisible : l'annuaire n'est pas interrogé ; une panne ne bloque rien", async () => {
  let calls = 0
  const lookup = async () => { calls++; return [{ siret: "12345678900011", name: "a", address: "" }] }
  const read = { ...base, siret: "99999999900011" }
  assert.equal(await enrichWithSirene(read, lookup), read)
  const noName = { ...base, supplier: null }
  assert.equal(await enrichWithSirene(noName, lookup), noName)
  assert.equal(calls, 0)
  assert.equal(await enrichWithSirene(base, async () => { throw new Error("réseau") }), base)
  assert.equal(await enrichWithSirene(base, async () => []), base)
})

test("requête à l'annuaire : seuls le nom et le code postal du fournisseur sortent, réponse en erreur ignorée", async () => {
  const urls: string[] = [], logs: string[] = []
  const log = (line: string) => { logs.push(line) }
  const ok = (async (input: RequestInfo | URL) => { urls.push(String(input)); return new Response(JSON.stringify(response(etab("12345678900011", "13002"))), { status: 200 }) }) as typeof fetch
  assert.equal((await createSireneLookup(ok, log)({ name: "  Le   Bistrot du Port ", postalCode: "13002" })).length, 1)
  const u = new URL(urls[0])
  assert.equal(u.origin + u.pathname, "https://recherche-entreprises.api.gouv.fr/search")
  assert.deepEqual([...u.searchParams.keys()].sort(), ["code_postal", "per_page", "q"])
  assert.equal(u.searchParams.get("q"), "Le Bistrot du Port"); assert.equal(u.searchParams.get("code_postal"), "13002")
  assert.equal(urls.length, 1)
  await createSireneLookup(ok, log)({ name: "x".repeat(300), postalCode: null })
  assert.equal(new URL(urls[1]).searchParams.get("q")?.length, 100); assert.equal(new URL(urls[1]).searchParams.has("code_postal"), false)
  assert.deepEqual(await createSireneLookup(ok, log)({ name: "ab", postalCode: null }), []); assert.equal(urls.length, 2)
  const ko = (async () => new Response("trop de requêtes", { status: 429 })) as typeof fetch
  assert.deepEqual(await createSireneLookup(ko, log)({ name: "Le Bistrot", postalCode: null }), [])
  const down = (async () => { throw new DOMException("délai", "TimeoutError") }) as typeof fetch
  assert.deepEqual(await createSireneLookup(down, log)({ name: "Le Bistrot", postalCode: "13002" }), [])
  assert.deepEqual(logs, [
    "[sirene] essai=1/1 code_postal=lu http=200 resultats=1 retenus=1",
    "[sirene] essai=1/1 code_postal=absent http=200 resultats=1 retenus=1",
    "[sirene] aucun essai : nom trop court",
    "[sirene] essai=1/1 code_postal=absent http=429",
    "[sirene] essai=1/1 code_postal=lu erreur=TimeoutError",
  ])
  // La trace ne contient jamais le nom du fournisseur ni un SIRET.
  for (const line of logs) assert.doesNotMatch(line, /Bistrot|\d{14}/)
})

test("nom du ticket : deuxième essai sans les mots génériques quand le premier ne donne rien", async () => {
  assert.deepEqual(sireneQueries("RESTAURANT  Le Bistrot du Port SARL"), ["RESTAURANT Le Bistrot du Port SARL", "Le Bistrot du Port"])
  assert.deepEqual(sireneQueries("Café  de la Gare"), ["Café de la Gare"])
  assert.deepEqual(sireneQueries("Chez Paulette"), ["Chez Paulette"])
  assert.deepEqual(sireneQueries("SARL"), ["SARL"])
  assert.deepEqual(sireneQueries("*** LE PORT *** / 04.91"), ["LE PORT 04 91"])
  assert.deepEqual(sireneQueries("ab"), [])
  const asked: string[] = []
  const second = (async (input: RequestInfo | URL) => {
    const q = new URL(String(input)).searchParams.get("q")!; asked.push(q)
    return new Response(JSON.stringify(q === "Le Bistrot du Port" ? response(etab("12345678900011", "13002")) : { results: [] }), { status: 200 })
  }) as typeof fetch
  const found = await createSireneLookup(second, () => {})({ name: "Restaurant Le Bistrot du Port SARL", postalCode: "13002" })
  assert.equal(found.length, 1); assert.deepEqual(asked, ["Restaurant Le Bistrot du Port SARL", "Le Bistrot du Port"])
})

test("chaîne complète : ticket TTC seul → montants estimés puis SIRET ; sans annuaire, montants seuls", async () => {
  const full = await enrichSupplierExtraction(base, async () => [{ siret: "12345678900011", name: "a", address: "" }])
  assert.equal(full.totalHTCents, BigInt(4364)); assert.equal(full.siret, "12345678900011"); assert.deepEqual(full.estimated, ["amounts", "vatRate", "siret"])
  const offline = await enrichSupplierExtraction(base, null)
  assert.equal(offline.siret, null); assert.deepEqual(offline.estimated, ["amounts", "vatRate"])
})

test("drapeau : actif par défaut, coupé par SUPPLIER_SIRENE_LOOKUP_ENABLED=false, jamais en test", () => {
  assert.equal(isSireneLookupEnabled({}), true)
  assert.equal(isSireneLookupEnabled({ SUPPLIER_SIRENE_LOOKUP_ENABLED: "true" }), true)
  assert.equal(isSireneLookupEnabled({ SUPPLIER_SIRENE_LOOKUP_ENABLED: "false" }), false)
  assert.equal(isSireneLookupEnabled({ NODE_ENV: "test" }), false)
  assert.equal(isSireneLookupEnabled({ NODE_TEST_CONTEXT: "child" }), false)
  assert.equal(isSireneLookupEnabled(), false)
})

test("métadonnées renvoyées au serveur : champs estimés conservés, propositions et code postal retirés", () => {
  const meta = supplierOcrMetadata({ supplier: "x", rawText: "brut", postalCode: "13002", siretCandidates: [{ siret: "1" }], estimated: ["siret"] })
  assert.deepEqual(meta, { supplier: "x", estimated: ["siret"] })
  const form = { supplierName: "Le Bistrot", number: "T-12", date: "2026-11-30", totalHT: "43,64", vat: "4,36", totalTTC: "48,00" }
  const ok = parseSupplierForm({ ...form, ocr: { supplier: "Le Bistrot", estimated: ["amounts", "vatRate", "siret"] } })
  assert.equal(ok.ok, true)
  assert.equal(parseSupplierForm({ ...form, ocr: { estimated: ["autre"] } }).ok, false)
  assert.equal(parseSupplierForm({ ...form, ocr: { siretCandidates: [] } }).ok, false)
})

test("mention de revue côté comptabilité", () => {
  assert.equal(describeOcrAdjustments(null), "")
  assert.equal(describeOcrAdjustments({ amountsAdjusted: true }), " — montants ajustés (HT + TVA ≠ TTC lu)")
  assert.equal(describeOcrAdjustments({ amountsAdjusted: true, estimated: ["amounts", "vatRate", "siret"] }), " — HT et TVA estimés depuis le TTC au taux de 10 % (restauration) ; SIRET trouvé dans l’annuaire des entreprises, absent de la pièce")
  assert.equal(describeOcrAdjustments({ amountsAdjusted: true, estimated: ["amounts"] }), " — HT et TVA calculés depuis le TTC au taux imprimé")
  assert.equal(describeOcrAdjustments({ estimated: "x" }), "")
})

test("trace du motif : SIRET lu, nom non lu, recherche lancée ou désactivée", () => {
  assert.equal(describeSireneDecision({ ...base, siret: "12345678901234" }, true), "inutile:siret_lu")
  assert.equal(describeSireneDecision({ ...base, siret: null, supplier: null }, true), "impossible:nom_non_lu")
  assert.equal(describeSireneDecision({ ...base, siret: null, supplier: "Chez Paul" }, true), "lancee")
  assert.equal(describeSireneDecision({ ...base, siret: null, supplier: "Chez Paul" }, false), "desactivee")
})
