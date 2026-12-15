/**
 * Lot 19 : connexion avec Google pour un compte existant — règle pure (drapeau, adresse vérifiée) et câblage
 * (fournisseur seulement si allumé, refus renvoyé sur /login, mêmes contrôles que le mot de passe, rien de Google gardé).
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import { GOOGLE_REFUSED_ID, GOOGLE_SIGNIN_ERROR_MESSAGE, isGoogleSignInEnabled, planGoogleEmail } from "@/lib/auth/google-signin"

const read = (p: string) => readFileSync(p, "utf8")

describe("drapeau", () => {
  it("allumée seulement avec GOOGLE_SIGNIN_ENABLED=\"true\" et le client OAuth complet", () => {
    const full = { GOOGLE_SIGNIN_ENABLED: "true", GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret" }
    assert.equal(isGoogleSignInEnabled(full), true)
    assert.equal(isGoogleSignInEnabled({}), false)
    for (const v of ["1", "TRUE", "oui", ""]) assert.equal(isGoogleSignInEnabled({ ...full, GOOGLE_SIGNIN_ENABLED: v }), false)
    assert.equal(isGoogleSignInEnabled({ ...full, GOOGLE_CLIENT_ID: " " }), false)
    assert.equal(isGoogleSignInEnabled({ ...full, GOOGLE_CLIENT_SECRET: undefined }), false)
  })
})

describe("adresse prouvée par Google", () => {
  it("adresse vérifiée : acceptée, en minuscules", () => {
    assert.deepEqual(planGoogleEmail({ email: " Ana.Martin@Exemple.FR ", email_verified: true }), { ok: true, email: "ana.martin@exemple.fr" })
  })
  it("non vérifiée, vérification ambiguë, adresse absente ou mal formée : refusée", () => {
    for (const v of [false, "true", 1, undefined, null]) assert.deepEqual(planGoogleEmail({ email: "a@b.fr", email_verified: v }), { ok: false, reason: "GOOGLE_EMAIL_UNVERIFIED" })
    for (const e of [undefined, "", "pas-une-adresse", "a b@c.fr", 42]) assert.deepEqual(planGoogleEmail({ email: e, email_verified: true }), { ok: false, reason: "GOOGLE_NO_EMAIL" })
    assert.deepEqual(planGoogleEmail(null), { ok: false, reason: "GOOGLE_NO_EMAIL" })
  })
  it("le marqueur de refus ne ressemble à aucun identifiant de compte ; le message ne dit pas pourquoi", () => {
    assert.doesNotMatch(GOOGLE_REFUSED_ID, /^c[a-z0-9]{20,}$/)
    assert.doesNotMatch(GOOGLE_SIGNIN_ERROR_MESSAGE, /vérifiée|inactif|désactivé/)
  })
})

describe("câblage", () => {
  const auth = read("src/auth.ts")
  it("le fournisseur Google n'existe que si la connexion est allumée ; portée minimale ; choix du compte", () => {
    assert.match(auth, /const googleProvider = isGoogleSignInEnabled\(\)\s*\? \[Google\(/)
    assert.match(auth, /scope: "openid email profile", prompt: "select_account"/)
    assert.match(auth, /providers: \[\s*\.\.\.googleProvider,/)
  })
  const session = read("src/lib/auth/session-user.ts")
  it("Google ne crée aucun compte : adresse vérifiée, compte existant et actif, puis mêmes contrôles que le mot de passe", () => {
    const profile = /async profile\(googleProfile\) \{[\s\S]*?\n      \},/.exec(auth)?.[0] ?? ""
    assert.match(profile, /googleSignInOrSignup\(prisma, googleProfile, await takeGoogleSignupIntent\(\), logLoginRefusal\)/)
    assert.doesNotMatch(profile, /\.create\(|upsert|password/)
    const google = /export async function googleSignInOrSignup[\s\S]*?\n\}/.exec(session)?.[0] ?? ""
    assert.match(google, /planGoogleEmail\(googleProfile\)[\s\S]*sessionUserFor\(db, plan\.email, log\)[\s\S]*presentUser\(db, user, log\)/)
    // Lot 20 : seule création possible, l'entreprise d'une intention d'inscription signée, si l'adresse est libre.
    assert.match(google, /if \(intent\) \{[\s\S]*if \(!exists\) \{[\s\S]*createCompanyWithAdmin\(/)
    assert.equal((session.match(/\.create\(|upsert/g) ?? []).length, 0)
    assert.doesNotMatch(auth, /PrismaAdapter|access_token|refresh_token/)
  })
  it("la connexion par mot de passe passe par les mêmes contrôles (compte actif, société active)", () => {
    assert.match(auth, /const user = await sessionUserWith\(prisma, email, logLoginRefusal\)\n        if \(!user\) return null/)
    assert.match(auth, /bcrypt\.compare\(password, user\.password\)/)
    assert.match(auth, /return presentUserWith\(prisma, user, logLoginRefusal\)/)
    assert.match(session, /if \(!user\.active\) \{ log\("USER_INACTIVE"\); return null \}/)
    assert.match(session, /if \(!access\) \{ log\("NO_ACTIVE_COMPANY_ACCESS"\); return null \}/)
  })
  it("un refus revient sur /login ; le jeton refuse le marqueur de refus", () => {
    assert.match(auth, /account\?\.provider === "google" && \(!user\?\.id \|\| user\.id === GOOGLE_REFUSED_ID\)\) return `\/login\?erreur=\$\{GOOGLE_SIGNIN_ERROR_PARAM\}`/)
    assert.match(auth, /if \(user\.id === GOOGLE_REFUSED_ID\) return null/)
    assert.match(auth, /role: "CLIENT" as const, companyId: null, moduleGrants: \[\]/)
  })
  it("la page n'affiche le bouton que si la connexion est allumée ; l'action ne fait rien sinon", () => {
    const page = read("src/app/(auth)/login/page.tsx")
    assert.match(page, /googleAction=\{isGoogleSignInEnabled\(\) \? signInWithGoogleAction : undefined\}/)
    const action = read("src/lib/actions/google-signin.actions.ts")
    assert.match(action, /if \(!isGoogleSignInEnabled\(\)\) redirect\("\/login"\)/)
    assert.match(action, /signIn\("google", \{ redirectTo: "\/login" \}\)/)
    const ui = read("src/components/auth/LoginExperience.tsx")
    assert.match(ui, /\{googleAction && \(/)
    assert.match(ui, /Continuer avec Google/)
    assert.match(ui, /role="alert"[^>]*>\{GOOGLE_SIGNIN_ERROR_MESSAGE\}/)
  })
})
