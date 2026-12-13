/**
 * Lot 21 : « Mes entreprises » — règle pure (nom, CGU, prénom/nom de la fiche) et câblage (administrateur seulement,
 * plafond par compte, bascule vers la nouvelle entreprise, lien du menu du compte).
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import { MAX_COMPANIES_PER_ACCOUNT, planCompanyForm, splitPersonName, TERMS_REQUIRED_ERROR } from "@/lib/auth/company-signup"
import { planGoogleSignupForm } from "@/lib/auth/google-signup"

const read = (p: string) => readFileSync(p, "utf8")

describe("règle", () => {
  it("nom nettoyé, CGU obligatoires ; même règle que l'inscription avec Google", () => {
    assert.deepEqual(planCompanyForm("  Filiale   Sud ", "on"), { ok: true, companyName: "Filiale Sud" })
    assert.deepEqual(planCompanyForm("Filiale Sud", undefined), { ok: false, error: TERMS_REQUIRED_ERROR })
    assert.equal(planCompanyForm("F", "on").ok, false)
    assert.equal(planGoogleSignupForm, planCompanyForm)
  })
  it("prénom et nom de la fiche tirés du nom du compte, sinon de l'e-mail", () => {
    assert.deepEqual(splitPersonName("Jean  Pierre Dupont", "j@x.fr"), { firstName: "Jean", lastName: "Pierre Dupont" })
    assert.deepEqual(splitPersonName("Jean", "j@x.fr"), { firstName: "Jean", lastName: "-" })
    assert.deepEqual(splitPersonName("ana@exemple.fr", "ana@exemple.fr"), { firstName: "ana", lastName: "-" })
    assert.deepEqual(splitPersonName(null, "ana@exemple.fr"), { firstName: "ana", lastName: "-" })
  })
  it("plafond raisonnable", () => { assert.equal(MAX_COMPANIES_PER_ACCOUNT, 10) })
})

describe("câblage", () => {
  const action = read("src/lib/actions/my-companies.actions.ts")
  it("administrateur seulement, formulaire vérifié, plafond, puis bascule vers la nouvelle entreprise", () => {
    assert.match(action, /if \(session\.user\.role !== "ADMIN"\) return \{ error:[\s\S]*planCompanyForm\([\s\S]*companies\.size >= MAX_COMPANIES_PER_ACCOUNT[\s\S]*createAdditionalCompany\(prisma, \{ userId: session\.user\.id,[\s\S]*unstable_update\(\{ user: \{ companyId: company\.id \} \}\)[\s\S]*redirect\("\/onboarding"\)/)
  })
  it("la création ajoute une fiche ADMIN dans la nouvelle entreprise et trace les CGU ; l'entreprise d'origine ne change pas", () => {
    const fn = read("src/lib/auth/company-signup.ts").split("export async function createAdditionalCompany")[1] ?? ""
    assert.match(fn, /tx\.employee\.create\(\{\s*data: \{ userId: input\.userId, companyId: company\.id, role: "ADMIN"/)
    assert.match(fn, /tx\.historyLog\.create[\s\S]*TERMS_ACCEPTANCE_ENTITY[\s\S]*LEGAL_TERMS_VERSION/)
    assert.doesNotMatch(fn, /tx\.user\.(update|create)/)
  })
  it("la page refuse clients et super-administrateur ; formulaire réservé aux administrateurs ; bascule par l'action existante", () => {
    const page = read("src/app/(dashboard)/mes-entreprises/page.tsx")
    assert.match(page, /if \(session\.user\.role === "CLIENT" \|\| session\.user\.role === "SUPER_ADMIN"\) redirect\("\/dashboard"\)/)
    assert.match(page, /\{session\.user\.role === "ADMIN" && \(/)
    assert.match(page, /<form action=\{switchCompany\}>/)
  })
  it("le menu du compte mène à « Mes entreprises » (pas pour un client ni le super-administrateur)", () => {
    const menu = read("src/components/layout/AccountMenu.tsx")
    assert.match(menu, /user\.role !== "CLIENT" && user\.role !== "SUPER_ADMIN" && \([\s\S]*href="\/mes-entreprises"[\s\S]*Mes entreprises/)
  })
})
