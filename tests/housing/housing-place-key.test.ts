import { test } from "node:test"
import assert from "node:assert/strict"
import { buildHousingMatchKey, resolveZipCode, simplifyText } from "../../src/lib/housing/housing-place-key"

test("simplifyText retire accents, ponctuation et majuscules", () => {
  assert.equal(simplifyText("  12, Av. Jean-Jaurès  "), "12 av jean jaures")
})

test("adresse complète et adresse courte + code postal donnent la même clé", () => {
  const full = buildHousingMatchKey({ address: "12 av. Jean-Jaurès, 76000 Rouen" })
  const short = buildHousingMatchKey({ address: "12 avenue Jean Jaures", zipCode: "76000", city: "Rouen" })
  assert.equal(full, "12 avenue jean jaures|76000")
  assert.equal(short, full)
})

test("la ville répétée dans l'adresse et « France » sont ignorées", () => {
  const a = buildHousingMatchKey({ address: "3 rue de la Paix 76000 Rouen France", city: "Rouen" })
  const b = buildHousingMatchKey({ address: "3 r. de la Paix", zipCode: "76000" })
  assert.equal(a, b)
})

test("sans code postal, la ville sert de zone", () => {
  assert.equal(buildHousingMatchKey({ address: "5 bd Victor Hugo", city: "Nîmes" }), "5 boulevard victor hugo|nimes")
})

test("deux adresses différentes ne se confondent pas", () => {
  const a = buildHousingMatchKey({ address: "5 rue Verte", zipCode: "75011" })
  const b = buildHousingMatchKey({ address: "7 rue Verte", zipCode: "75011" })
  const c = buildHousingMatchKey({ address: "5 rue Verte", zipCode: "69003" })
  assert.notEqual(a, b)
  assert.notEqual(a, c)
})

test("adresse vide → pas de clé", () => {
  assert.equal(buildHousingMatchKey({ address: "  , " }), null)
  assert.equal(buildHousingMatchKey({ address: null }), null)
})

test("resolveZipCode préfère le code saisi puis celui de l'adresse", () => {
  assert.equal(resolveZipCode({ address: "1 rue A, 13001 Marseille", zipCode: "13002" }), "13002")
  assert.equal(resolveZipCode({ address: "1 rue A, 13001 Marseille" }), "13001")
  assert.equal(resolveZipCode({ address: "1 rue A" }), null)
})

test("splitFrenchAddress sépare voie, code postal et ville", async () => {
  const { splitFrenchAddress } = await import("../../src/lib/housing/housing-place-key")
  assert.deepEqual(splitFrenchAddress({ address: "12 av. Jean-Jaurès, 76000 Rouen, France" }), { street: "12 av. Jean-Jaurès", zipCode: "76000", city: "Rouen" })
  assert.deepEqual(splitFrenchAddress({ address: "4 rue du Port", zipCode: "76600", city: "Le Havre" }), { street: "4 rue du Port", zipCode: "76600", city: "Le Havre" })
  assert.deepEqual(splitFrenchAddress({ address: "1 rue A 13001", city: "Marseille" }), { street: "1 rue A", zipCode: "13001", city: "Marseille" })
})

test("cleanPropertyName écarte les bouts de phrase Booking et les noms qui répètent l'adresse", async () => {
  const { cleanPropertyName } = await import("../../src/lib/housing/housing-place-key")
  assert.equal(cleanPropertyName("ement à Arles est confirmé.", "474 Chemin de la Prairie"), null)
  assert.equal(cleanPropertyName("de vacances à Montauban est confirmée.", "1265 Avenue Henry Dunant"), null)
  assert.equal(cleanPropertyName("Votre réservation", "1 rue A"), null)
  assert.equal(cleanPropertyName("72 Rue Bayard", "72 Rue Bayard, 31000 Toulouse"), null)
  assert.equal(cleanPropertyName("CASA JAUNE", "3 rue B"), "CASA JAUNE")
  assert.equal(cleanPropertyName("Vacancéole - Les Rives de Pont-Aven", "Rue C"), "Vacancéole - Les Rives de Pont-Aven")
  assert.equal(cleanPropertyName("La Denais, Héric", "La Denais"), "La Denais, Héric")
  assert.equal(cleanPropertyName("  ", "x"), null)
})
