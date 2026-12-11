/** Heures RH, lot 10 : logique pure de la signature du contrat et des services (aucune base). */
import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { parseDay } from "@/lib/hr-hours/hr-hours.core"
import { STAFF_ERRORS, contractTerms, nameMatches, planDecline, planDepartmentName, planSignatureRequest, sameDepartmentName, shortHash, signatureContent, signatureState } from "@/lib/hr-hours/staff.core"

const day = (s: string) => parseDay(s) as Date
const CDI = { type: "CDI" as const, startDate: day("2026-02-02"), endDate: null, weeklyMinutes: 2100, hourlyRateCents: 1250, monthlyBaseCents: null }

describe("termes du contrat", () => {
  it("phrase complète, stable, sans date de fin puis avec", () => {
    assert.equal(contractTerms(CDI), "CDI à partir du 2 février 2026, sans date de fin · 35 h par semaine · 12,50 € brut de l'heure")
    const cdd = contractTerms({ ...CDI, type: "CDD", endDate: day("2026-08-31"), weeklyMinutes: 1050, hourlyRateCents: null, monthlyBaseCents: 190000 })
    assert.equal(cdd, "CDD à partir du 2 février 2026 jusqu'au 31 août 2026 · 17 h 30 par semaine · 1900,00 € brut par mois")
  })
  it("toute modification d'un terme change la phrase", () => {
    const base = contractTerms(CDI)
    for (const change of [{ weeklyMinutes: 2340 }, { hourlyRateCents: 1300 }, { endDate: day("2027-01-31") }, { startDate: day("2026-03-01") }, { type: "CDD" as const }, { monthlyBaseCents: 1 }]) assert.notEqual(contractTerms({ ...CDI, ...change }), base)
  })
})

describe("demande de signature", () => {
  it("titre par défaut selon la nature ; texte facultatif, fins de ligne unifiées", () => {
    assert.deepEqual(planSignatureRequest({ kind: "CONTRACT", title: "  ", body: "" }), { ok: true, value: { kind: "CONTRACT", title: "Contrat de travail", body: "" } })
    assert.deepEqual(planSignatureRequest({ kind: "AMENDMENT", title: " Passage   à 39 h ", body: "Article 1\r\nDurée\r" }), { ok: true, value: { kind: "AMENDMENT", title: "Passage à 39 h", body: "Article 1\nDurée" } })
  })
  it("nature inconnue, titre ou texte trop longs : refusés, jamais tronqués", () => {
    assert.deepEqual(planSignatureRequest({ kind: "AUTRE", title: "", body: "" }), { ok: false, error: STAFF_ERRORS.kind })
    assert.deepEqual(planSignatureRequest({ kind: "CONTRACT", title: "x".repeat(121), body: "" }), { ok: false, error: STAFF_ERRORS.title })
    assert.deepEqual(planSignatureRequest({ kind: "CONTRACT", title: "", body: "x".repeat(20001) }), { ok: false, error: STAFF_ERRORS.body })
    assert.equal(planSignatureRequest({ kind: "CONTRACT", title: "x".repeat(120), body: "x".repeat(20000) }).ok, true)
  })
  it("contenu signé : forme stable, sensible à chaque partie", () => {
    const d = { kind: "CONTRACT", title: "T", terms: "termes", body: "texte" }
    assert.equal(signatureContent(d), '["CONTRACT","T","termes","texte"]')
    for (const k of ["kind", "title", "terms", "body"] as const) assert.notEqual(signatureContent({ ...d, [k]: "autre" }), signatureContent(d))
    assert.notEqual(signatureContent({ ...d, title: "T\",\"x", terms: "" }), signatureContent({ ...d, title: "T", terms: "x" }))
    assert.equal(shortHash("abcdef0123456789"), "abcdef012345")
  })
})

describe("nom retapé", () => {
  it("prénom nom ou nom prénom, sans accents ni casse, espaces et tirets libres", () => {
    for (const typed of ["Léo Petit", "leo petit", "PETIT LEO", "  Léo   Petit ", "Petit, Léo"]) assert.equal(nameMatches(typed, "Léo", "Petit"), true, typed)
    assert.equal(nameMatches("jean pierre de la tour", "Jean-Pierre", "de La Tour"), true)
  })
  it("autre personne, nom seul ou vide : refusé", () => {
    for (const typed of ["", " ", "Léo", "Petit", "Zoé Roux", "Léo Petits", "Léo Petit Junior"]) assert.equal(nameMatches(typed, "Léo", "Petit"), false, typed)
    assert.equal(nameMatches("", "", ""), false)
  })
})

describe("état affiché et refus", () => {
  it("signé puis contrat modifié : à refaire ; les autres états ne changent pas", () => {
    assert.equal(signatureState({ status: "SIGNED", terms: "a" }, "a"), "SIGNED")
    assert.equal(signatureState({ status: "SIGNED", terms: "a" }, "b"), "OUTDATED")
    for (const status of ["PENDING", "DECLINED", "WITHDRAWN"] as const) assert.equal(signatureState({ status, terms: "a" }, "b"), status)
  })
  it("motif de refus : facultatif, 300 caractères au plus", () => {
    assert.deepEqual(planDecline("  pas   d'accord "), { ok: true, value: "pas d'accord" })
    assert.deepEqual(planDecline(""), { ok: true, value: "" })
    assert.deepEqual(planDecline("x".repeat(301)), { ok: false, error: STAFF_ERRORS.reason })
  })
})

describe("services", () => {
  it("nom resserré, 1 à 60 caractères", () => {
    assert.deepEqual(planDepartmentName("  Bureau   d'études "), { ok: true, value: "Bureau d'études" })
    assert.deepEqual(planDepartmentName("   "), { ok: false, error: STAFF_ERRORS.departmentName })
    assert.deepEqual(planDepartmentName("x".repeat(61)), { ok: false, error: STAFF_ERRORS.departmentName })
    assert.equal(planDepartmentName("x".repeat(60)).ok, true)
  })
  it("deux noms identiques sans accents ni casse", () => {
    assert.equal(sameDepartmentName("Comptabilité", "comptabilite"), true)
    assert.equal(sameDepartmentName("Bureau d'études", "BUREAU D ETUDES"), true)
    assert.equal(sameDepartmentName("Atelier", "Ateliers"), false)
  })
})
