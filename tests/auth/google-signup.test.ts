/**
 * Lot 20 : créer son entreprise avec Google — formulaire, cookie signé (falsification, expiration, version des CGU),
 * câblage (bouton seulement si allumé, cookie lu une fois, création seulement si l'adresse est libre).
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import { GOOGLE_SIGNUP_TTL_SECONDS, planGoogleSignupForm, readGoogleSignupIntent, signGoogleSignupIntent } from "@/lib/auth/google-signup"
import { LEGAL_TERMS_VERSION } from "@/lib/legal/legal-documents"

const read = (p: string) => readFileSync(p, "utf8")
const SECRET = "secret-de-test"
const T0 = Date.UTC(2026, 11, 10, 9, 0, 0)

describe("formulaire", () => {
  it("nom nettoyé, CGU obligatoires, bornes de longueur", () => {
    assert.deepEqual(planGoogleSignupForm("  BTP   Dupont  ", "on"), { ok: true, companyName: "BTP Dupont" })
    assert.equal(planGoogleSignupForm("BTP", null).ok, false)
    assert.equal(planGoogleSignupForm("B", "on").ok, false)
    assert.equal(planGoogleSignupForm("x".repeat(121), "on").ok, false)
    assert.equal(planGoogleSignupForm(undefined, "on").ok, false)
  })
})

describe("cookie signé", () => {
  const token = signGoogleSignupIntent("BTP Dupont", SECRET, T0)
  it("relu tel quel pendant 10 minutes, avec la version des CGU en cours", () => {
    assert.deepEqual(readGoogleSignupIntent(token, SECRET, T0 + 60_000), { companyName: "BTP Dupont", termsVersion: LEGAL_TERMS_VERSION, exp: T0 / 1000 + GOOGLE_SIGNUP_TTL_SECONDS })
  })
  it("expiré, mauvais secret, absent : refusé", () => {
    assert.equal(readGoogleSignupIntent(token, SECRET, T0 + (GOOGLE_SIGNUP_TTL_SECONDS + 1) * 1000), null)
    assert.equal(readGoogleSignupIntent(token, "autre", T0), null)
    assert.equal(readGoogleSignupIntent(undefined, SECRET, T0), null)
    assert.equal(readGoogleSignupIntent(token, undefined, T0), null)
  })
  it("contenu modifié ou signature retouchée : refusé", () => {
    const [body, sig] = token.split(".")
    const forged = Buffer.from(JSON.stringify({ companyName: "Autre", termsVersion: LEGAL_TERMS_VERSION, exp: 9e9 })).toString("base64url")
    assert.equal(readGoogleSignupIntent(`${forged}.${sig}`, SECRET, T0), null)
    assert.equal(readGoogleSignupIntent(`${body}.${sig.slice(0, -1)}A`, SECRET, T0), null)
    assert.equal(readGoogleSignupIntent(`${body}.${sig}.x`, SECRET, T0), null)
    assert.equal(readGoogleSignupIntent("pas-un-jeton", SECRET, T0), null)
  })
})

describe("câblage", () => {
  it("la page n'offre l'inscription Google que si elle est allumée ; même case CGU obligatoire et mêmes liens", () => {
    assert.match(read("src/app/(auth)/inscription/page.tsx"), /googleAction=\{isGoogleSignInEnabled\(\) \? startGoogleSignupAction : undefined\}/)
    const ui = read("src/components/auth/InscriptionForm.tsx")
    const google = ui.slice(ui.indexOf("function GoogleSignup"))
    assert.match(google, /name="acceptTerms" type="checkbox" required/)
    for (const href of ["/cgu", "/accord-sous-traitance", "/confidentialite"]) assert.ok(google.includes(`href="${href}"`))
  })
  it("l'action vérifie le formulaire avant de poser le cookie (httpOnly, 10 min) et de partir chez Google", () => {
    const a = read("src/lib/actions/google-signin.actions.ts")
    const fn = a.slice(a.indexOf("export async function startGoogleSignupAction"))
    assert.match(fn, /if \(!isGoogleSignInEnabled\(\)\) redirect\("\/inscription"\)[\s\S]*if \(!plan\.ok\) return \{ error: plan\.error \}[\s\S]*cookies\(\)\)\.set\(GOOGLE_SIGNUP_COOKIE[\s\S]*httpOnly: true, sameSite: "lax"[\s\S]*maxAge: GOOGLE_SIGNUP_TTL_SECONDS[\s\S]*signIn\("google", \{ redirectTo: "\/onboarding" \}\)/)
  })
  it("au retour, le cookie est lu une seule fois puis effacé", () => {
    const auth = read("src/auth.ts")
    assert.match(auth, /const token = jar\.get\(GOOGLE_SIGNUP_COOKIE\)\?\.value\n\s+if \(token\) jar\.delete\(GOOGLE_SIGNUP_COOKIE\)\n\s+return readGoogleSignupIntent\(token, sessionSecret\(\)\)/)
  })
  it("l'inscription par e-mail et par Google passent par la même création (CGU tracées)", () => {
    assert.match(read("src/lib/actions/register.actions.ts"), /await createCompanyWithAdmin\(prisma, \{/)
    assert.match(read("src/lib/auth/session-user.ts"), /createCompanyWithAdmin\(db, \{[\s\S]*via: "google"/)
  })
})
