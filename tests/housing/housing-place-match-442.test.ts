// #442 — « Réserver ici » : rattachement séjour ↔ fiche du carnet quand la ville ou le code postal change.
// Données entièrement fictives (voies, communes, codes postaux et identifiants inventés).
import { test } from "node:test"
import assert from "node:assert/strict"
import {
  buildHousingMatchKey,
  classifyPlaceMatch,
  normalizeCity,
  normalizeZipCode,
  parseZipField,
  resolveArea,
  sameStayAddress,
  stayFitsPlace,
} from "../../src/lib/housing/housing-place-key"
import { housingPlaceIdToSubmit, stayPrefillForPlace } from "../../src/lib/housing/housing-prefill"

const place = { id: "place-fictive-1", address: "12 rue du Test", city: "Ville A", zipCode: "12345", hostName: null, hostPhone: null }
const fiche = { address: place.address, city: place.city, zipCode: place.zipCode }

// ─── Clé de rapprochement : format inchangé ─────────────────────────────────
test("clé : format « voie|code postal » inchangé, sinon « voie|ville »", () => {
  assert.equal(buildHousingMatchKey({ address: "12 rue du Test", city: "Ville A", zipCode: "12345" }), "12 rue du test|12345")
  assert.equal(buildHousingMatchKey({ address: "12 r. du Test", city: "Ville A", zipCode: null }), "12 rue du test|ville a")
  assert.equal(buildHousingMatchKey({ address: "", city: "Ville A", zipCode: "12345" }), null)
})

test("clé : deux communes partageant code postal et voie donnent la même clé (raison des garde-fous)", () => {
  assert.equal(
    buildHousingMatchKey({ address: "1 grande rue", city: "Ville A", zipCode: "12345" }),
    buildHousingMatchKey({ address: "1 grande rue", city: "Ville B", zipCode: "12345" }),
  )
})

// ─── Serveur (rattachement explicite) : stayFitsPlace ──────────────────────
test("serveur positif : séjour identique, forme différente, ou adresse complète cohérente", () => {
  assert.equal(stayFitsPlace(fiche, { ...fiche }), true)
  assert.equal(stayFitsPlace(fiche, { address: "12 R. du test", city: "VILLE A", zipCode: "12 345" }), true)
  assert.equal(stayFitsPlace(fiche, { address: "12 rue du Test, 12345 Ville A, France", city: "Ville A", zipCode: "12345" }), true)
  assert.equal(stayFitsPlace(fiche, { address: "12 rue du Test, 12345 Ville A", city: "", zipCode: "" }), true)
})

test("serveur positif : fiche sans ville ni code postal (alerte : chaînes vides)", () => {
  const sansZone = { address: "12 rue du Test", city: null, zipCode: null }
  assert.equal(stayFitsPlace(sansZone, { address: "12 rue du Test", city: "", zipCode: "" }), true)
})

test("régression Codex 1 : code postal « 12 346 » au lieu de « 12345 » → refusé", () => {
  assert.equal(stayFitsPlace(fiche, { ...fiche, zipCode: "12 346" }), false)
})

test("régression Codex 2 : même rue, ville supprimée, code postal inchangé → refusé", () => {
  assert.equal(stayFitsPlace(fiche, { address: "12 rue du Test", city: "", zipCode: "12345" }), false)
  assert.equal(stayFitsPlace(fiche, { address: "12 rue du Test", city: null, zipCode: "12345" }), false)
})

test("régression Codex 3 : adresse « …, 12345 Ville B » avec champs Ville A / 12345 sur fiche Ville A → refusé", () => {
  assert.equal(stayFitsPlace(fiche, { address: "12 rue du Test, 12345 Ville B", city: "Ville A", zipCode: "12345" }), false)
})

test("serveur négatif : ville ou code postal changé, code postal supprimé ou illisible, autre voie, adresse vide", () => {
  assert.equal(stayFitsPlace(fiche, { ...fiche, city: "Ville B" }), false)
  assert.equal(stayFitsPlace(fiche, { ...fiche, zipCode: "12346" }), false)
  assert.equal(stayFitsPlace(fiche, { ...fiche, zipCode: "" }), false)
  assert.equal(stayFitsPlace(fiche, { ...fiche, zipCode: "1234" }), false)
  assert.equal(stayFitsPlace(fiche, { ...fiche, zipCode: "12345 Ville B" }), false)
  assert.equal(stayFitsPlace(fiche, { address: "12 rue du Test, 12346 Ville A", city: "", zipCode: "" }), false)
  assert.equal(stayFitsPlace(fiche, { address: "12 rue du Test, 12346 Ville A", city: "Ville A", zipCode: "12345" }), false)
  assert.equal(stayFitsPlace(fiche, { ...fiche, address: "14 rue du Test" }), false)
  assert.equal(stayFitsPlace(fiche, { ...fiche, address: "" }), false)
  assert.equal(stayFitsPlace({ address: "", city: "Ville A", zipCode: "12345" }, { address: "", city: "Ville A", zipCode: "12345" }), false)
})

test("serveur négatif : fiche elle-même contradictoire → refusé", () => {
  const ficheIncoherente = { address: "12 rue du Test, 12345 Ville B", city: "Ville A", zipCode: "12345" }
  assert.equal(stayFitsPlace(ficheIncoherente, { ...ficheIncoherente }), false)
})

// ─── Formulaire : housingPlaceIdToSubmit (toujours appelé avec ville et code postal) ──
test("client positif : adresse, ville et code postal inchangés, ou forme seulement → rattachement gardé", () => {
  const prefill = stayPrefillForPlace(place)
  assert.equal(housingPlaceIdToSubmit(prefill, { address: "12 rue du Test", city: "Ville A", zipCode: "12345" }), "place-fictive-1")
  assert.equal(housingPlaceIdToSubmit(prefill, { address: " 12 R. du test ", city: "ville a", zipCode: "12 345" }), "place-fictive-1")
})

test("client positif : pré-remplissage d'alerte avec ville et code postal vides", () => {
  const alerte = { housingPlaceId: "place-fictive-2", address: "12 rue du Test", city: "", zipCode: "" }
  assert.equal(housingPlaceIdToSubmit(alerte, { address: "12 rue du Test", city: "", zipCode: "" }), "place-fictive-2")
})

test("client négatif : seule la ville change, seul le code postal change, « 12 346 », ville vidée ou ajoutée", () => {
  const prefill = stayPrefillForPlace(place)
  assert.equal(housingPlaceIdToSubmit(prefill, { address: "12 rue du Test", city: "Ville B", zipCode: "12345" }), "")
  assert.equal(housingPlaceIdToSubmit(prefill, { address: "12 rue du Test", city: "Ville A", zipCode: "12346" }), "")
  assert.equal(housingPlaceIdToSubmit(prefill, { address: "12 rue du Test", city: "Ville A", zipCode: "12 346" }), "")
  assert.equal(housingPlaceIdToSubmit(prefill, { address: "12 rue du Test", city: "", zipCode: "12345" }), "")
  const sansVille = stayPrefillForPlace({ ...place, city: null })
  assert.equal(housingPlaceIdToSubmit(sansVille, { address: "12 rue du Test", city: "Ville A", zipCode: "12345" }), "")
})

test("client négatif : adresse complète contradictoire saisie, fiche contradictoire, ou pas de fiche", () => {
  const prefill = stayPrefillForPlace(place)
  assert.equal(housingPlaceIdToSubmit(prefill, { address: "12 rue du Test, 12345 Ville B", city: "Ville A", zipCode: "12345" }), "")
  const incoherente = stayPrefillForPlace({ ...place, address: "12 rue du Test, 12345 Ville B" })
  assert.equal(housingPlaceIdToSubmit(incoherente, { address: "12 rue du Test, 12345 Ville B", city: "Ville A", zipCode: "12345" }), "")
  assert.equal(housingPlaceIdToSubmit(undefined, { address: "12 rue du Test", city: "Ville A", zipCode: "12345" }), "")
  assert.equal(housingPlaceIdToSubmit({ housingPlaceId: "", address: "" }, { address: "", city: "", zipCode: "" }), "")
})

test("client : trois champs requis pour conserver le rattachement au carnet", () => {
  const prefill = stayPrefillForPlace({ id: "p1", address: "3 avenue X", city: "Bron", zipCode: null, hostName: null, hostPhone: "04 00 00 00 00" })
  assert.deepEqual(prefill, { housingPlaceId: "p1", address: "3 avenue X", city: "Bron", zipCode: "", contactName: "", contactPhone: "04 00 00 00 00" })
  assert.equal(housingPlaceIdToSubmit(prefill, { address: "3 avenue X", city: "Bron", zipCode: "" }), "p1")
  assert.equal(housingPlaceIdToSubmit({ housingPlaceId: "", address: "" }, { address: "", city: "", zipCode: "" }), "")
  assert.equal(housingPlaceIdToSubmit(undefined, { address: "3 avenue X", city: "", zipCode: "" }), "")
})

// ─── Rattrapage automatique : classifyPlaceMatch ───────────────────────────
test("rattrapage positif : mêmes ville et code postal (champs ou adresse complète, forme différente)", () => {
  assert.equal(classifyPlaceMatch({ city: "Ville A", zipCode: "12345" }, { address: "12 r. du Test, 12345 VILLE A, France", city: null, zipCode: null }), "match")
  assert.equal(classifyPlaceMatch({ city: "Ville A Cedex", zipCode: "12345" }, { address: "12 rue du Test", city: "ville a", zipCode: "12345" }), "match")
  assert.equal(classifyPlaceMatch({ city: "Ville A", zipCode: null }, { address: "12 rue du Test", city: "Ville A", zipCode: "12345" }), "match")
})

test("rattrapage négatif : deux communes avec le même code postal → ignoré", () => {
  assert.equal(classifyPlaceMatch({ city: "Ville A", zipCode: "12345" }, { address: "1 grande rue", city: "Ville B", zipCode: "12345" }), "conflict")
  assert.equal(classifyPlaceMatch({ city: "Ville A", zipCode: "12345" }, { address: "1 grande rue, 12345 Ville B", city: null, zipCode: null }), "conflict")
})

test("rattrapage négatif : ville manquante d'un côté ou des deux → pas d'identité déduite, ignoré", () => {
  assert.equal(classifyPlaceMatch({ city: "Ville A", zipCode: "12345" }, { address: "12 rue du Test", city: null, zipCode: "12345" }), "conflict")
  assert.equal(classifyPlaceMatch({ city: null, zipCode: "12345" }, { address: "12 rue du Test", city: "Ville A", zipCode: "12345" }), "conflict")
  assert.equal(classifyPlaceMatch({ city: null, zipCode: "12345" }, { address: "12 rue du Test", city: null, zipCode: "12345" }), "conflict")
})

test("rattrapage négatif : séjour contradictoire, code postal illisible ou différent → ignoré", () => {
  assert.equal(classifyPlaceMatch({ city: "Ville A", zipCode: "12345" }, { address: "12 rue du Test, 12345 Ville B", city: "Ville A", zipCode: "12345" }), "conflict")
  assert.equal(classifyPlaceMatch({ city: "Ville A", zipCode: "12345" }, { address: "12 rue du Test", city: "Ville A", zipCode: "12 346" }), "conflict")
  assert.equal(classifyPlaceMatch({ city: "Ville A", zipCode: "12345" }, { address: "12 rue du Test", city: "Ville A", zipCode: "1234" }), "conflict")
  assert.equal(classifyPlaceMatch({ city: "Ville A", zipCode: "12349" }, { address: "12 rue du Test", city: "Ville A", zipCode: "12345" }), "conflict")
})

// ─── Normalisations et zone résolue ────────────────────────────────────────
test("normalisations et zone résolue", () => {
  assert.equal(normalizeCity("Paris 11e"), "paris")
  assert.equal(normalizeCity("Ville A CEDEX 9"), "ville a")
  assert.equal(normalizeCity("St-Test"), "saint test")
  assert.equal(normalizeCity("  "), null)
  assert.equal(normalizeZipCode("12 345"), "12345")
  assert.equal(normalizeZipCode("abc"), null)
  assert.deepEqual(resolveArea({ address: "12 rue du Test, 12345 Ville A", city: "", zipCode: "" }), { city: "ville a", zipCode: "12345", consistent: true })
  assert.deepEqual(resolveArea({ address: "12 rue du Test, 12345 Ville B", city: "Ville A", zipCode: "12345" }), { city: "ville a", zipCode: "12345", consistent: false })
  assert.equal(resolveArea({ address: "12 rue du Test", city: "Ville A", zipCode: "12 34" }).consistent, false)
  assert.equal(sameStayAddress({ address: "12 rue du Test", city: null, zipCode: null }, { address: "12 rue du Test", city: "", zipCode: "" }), true)
  assert.equal(sameStayAddress(fiche, { ...fiche, city: "" }), false)
})

// ─── v4 : lecture stricte du champ code postal (décision Codex) ────────────
test("CP accepté : un seul code à 5 chiffres, espacé, suivi de CEDEX (numéro) ou de la même commune", () => {
  assert.deepEqual(parseZipField("12345", null), { status: "ok", zip: "12345" })
  assert.deepEqual(parseZipField(" 12 345 ", null), { status: "ok", zip: "12345" })
  assert.deepEqual(parseZipField("12345 CEDEX", null), { status: "ok", zip: "12345" })
  assert.deepEqual(parseZipField("12345 Cedex 9", null), { status: "ok", zip: "12345" })
  assert.deepEqual(parseZipField("12 345 cedex 12", null), { status: "ok", zip: "12345" })
  assert.deepEqual(parseZipField("12345 Ville A", "Ville A"), { status: "ok", zip: "12345" })
  assert.deepEqual(parseZipField("12345 VILLE-A", "ville a"), { status: "ok", zip: "12345" })
  assert.deepEqual(parseZipField("12345, Ville A Cedex 9", "Ville A"), { status: "ok", zip: "12345" })
  assert.deepEqual(parseZipField("", "Ville A"), { status: "none" })
  assert.equal(normalizeZipCode("12345 CEDEX 9"), "12345")
})

test("CP refusé : autre commune, commune sans champ ville, plusieurs codes, ambigu ou illisible", () => {
  const invalid = { status: "invalid" }
  assert.deepEqual(parseZipField("12345 Ville B", "Ville A"), invalid)
  assert.deepEqual(parseZipField("12345 Ville A", null), invalid)
  assert.deepEqual(parseZipField("12345 Ville A", ""), invalid)
  assert.deepEqual(parseZipField("12345 12346", null), invalid)
  assert.deepEqual(parseZipField("12345/12346", null), invalid)
  assert.deepEqual(parseZipField("12345 CEDEX 12346", null), invalid)
  assert.deepEqual(parseZipField("12345 ou 12346", "Ville A"), invalid)
  assert.deepEqual(parseZipField("123456", null), invalid)
  assert.deepEqual(parseZipField("12 3456", null), invalid)
  assert.deepEqual(parseZipField("123 45", null), invalid)
  assert.deepEqual(parseZipField("1234", null), invalid)
  assert.deepEqual(parseZipField("abcde", null), invalid)
  assert.deepEqual(parseZipField("CEDEX 12345", null), invalid)
})

test("serveur : CEDEX et même commune acceptés, autre commune ou CP multiples refusés", () => {
  assert.equal(stayFitsPlace(fiche, { ...fiche, zipCode: "12345 CEDEX 9" }), true)
  assert.equal(stayFitsPlace(fiche, { ...fiche, zipCode: "12345 Ville A" }), true)
  assert.equal(stayFitsPlace(fiche, { ...fiche, zipCode: "12345 Ville B" }), false)
  assert.equal(stayFitsPlace(fiche, { ...fiche, zipCode: "12345 12346" }), false)
  assert.equal(stayFitsPlace(fiche, { address: "12 rue du Test, 12345 Ville A, 12346 Ville B", city: "Ville A", zipCode: "12345" }), false)
})

test("contradictions : séjour ou fiche incohérents détectés par resolveArea (rejet avant création de fiche)", () => {
  assert.equal(resolveArea({ address: "12 rue du Test, 12345 Ville B", city: "Ville A", zipCode: "12345" }).consistent, false)
  assert.equal(resolveArea({ address: "12 rue du Test, 12346 Ville A", city: "Ville A", zipCode: "12345" }).consistent, false)
  assert.equal(resolveArea({ address: "12 rue du Test, 12345 Ville A, 12346 Ville A", city: null, zipCode: null }).consistent, false)
  assert.equal(resolveArea({ address: "12 rue du Test", city: "Ville A", zipCode: "12345 Ville B" }).consistent, false)
  assert.equal(resolveArea({ address: "12 rue du Test", city: null, zipCode: "12345 Ville A" }).consistent, false)
  assert.equal(resolveArea({ address: "12 rue du Test, 12345 Ville A Cedex", city: "Ville A", zipCode: "12345 CEDEX" }).consistent, true)
})

test("rattrapage : adresse complète de la fiche contradictoire → ignoré ; CEDEX des deux côtés → rangé", () => {
  assert.equal(classifyPlaceMatch({ address: "12 rue du Test, 12345 Ville B", city: "Ville A", zipCode: "12345" }, { address: "12 rue du Test", city: "Ville A", zipCode: "12345" }), "conflict")
  assert.equal(classifyPlaceMatch({ address: "12 rue du Test", city: "Ville A", zipCode: "12345 CEDEX" }, { address: "12 rue du Test, 12345 Ville A Cedex 9", city: null, zipCode: null }), "match")
})

test("formulaire : CEDEX ajouté ou retiré = même code ; autre commune dans le champ CP → lien rompu", () => {
  const prefill = stayPrefillForPlace(place)
  assert.equal(housingPlaceIdToSubmit(prefill, { address: "12 rue du Test", city: "Ville A", zipCode: "12345 CEDEX" }), "place-fictive-1")
  assert.equal(housingPlaceIdToSubmit(prefill, { address: "12 rue du Test", city: "Ville A", zipCode: "12345 Ville B" }), "")
  assert.equal(housingPlaceIdToSubmit(prefill, { address: "12 rue du Test", city: "Ville A", zipCode: "12345 12346" }), "")
})

test("la ville dans le nom de la voie ne peut pas disparaître de la fiche", () => {
  assert.equal(stayFitsPlace({ ...fiche, address: "1 rue de Paris", city: "Paris" },
    { ...fiche, address: "1 rue de", city: "Paris" }), false)
})
