/**
 * Lot 20 : créer son entreprise avec Google. Le nom de l'entreprise et l'acceptation des CGU sont saisis avant de
 * partir chez Google ; ils reviennent dans un cookie signé (HMAC avec le secret de session), valable 10 minutes,
 * lu une seule fois au retour. Sans cookie valide, Google ne crée jamais rien (règle du lot 19).
 */
import { createHmac, timingSafeEqual } from "node:crypto"
import { LEGAL_TERMS_VERSION } from "@/lib/legal/legal-documents"

export const GOOGLE_SIGNUP_COOKIE = "pf_google_signup"
export const GOOGLE_SIGNUP_TTL_SECONDS = 600
export const COMPANY_NAME_MAX = 120

export type GoogleSignupIntent = { companyName: string; termsVersion: string; exp: number }

export function planGoogleSignupForm(companyName: unknown, acceptTerms: unknown):
  { ok: true; companyName: string } | { ok: false; error: string } {
  const name = typeof companyName === "string" ? companyName.replace(/\s+/g, " ").trim() : ""
  if (name.length < 2) return { ok: false, error: "Nom de l'entreprise requis (2 caractères min.)" }
  if (name.length > COMPANY_NAME_MAX) return { ok: false, error: `Nom de l'entreprise trop long (${COMPANY_NAME_MAX} caractères au plus).` }
  if (acceptTerms !== "on") return { ok: false, error: "Vous devez accepter les conditions générales d'utilisation pour créer votre espace." }
  return { ok: true, companyName: name }
}

const mac = (body: string, secret: string) => createHmac("sha256", secret).update(`google-signup.${body}`).digest("base64url")

export function signGoogleSignupIntent(companyName: string, secret: string, nowMs = Date.now()): string {
  const intent: GoogleSignupIntent = { companyName, termsVersion: LEGAL_TERMS_VERSION, exp: Math.floor(nowMs / 1000) + GOOGLE_SIGNUP_TTL_SECONDS }
  const body = Buffer.from(JSON.stringify(intent)).toString("base64url")
  return `${body}.${mac(body, secret)}`
}

/** Intention valide (signature, durée, version des CGU acceptée = version en cours), sinon `null`. */
export function readGoogleSignupIntent(token: string | undefined, secret: string | undefined, nowMs = Date.now()): GoogleSignupIntent | null {
  if (!token || !secret) return null
  const [body, sig, extra] = token.split(".")
  if (!body || !sig || extra !== undefined) return null
  const expected = Buffer.from(mac(body, secret))
  const given = Buffer.from(sig)
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null
  try {
    const v = JSON.parse(Buffer.from(body, "base64url").toString("utf8"))
    if (typeof v?.exp !== "number" || v.exp * 1000 < nowMs) return null
    if (v.termsVersion !== LEGAL_TERMS_VERSION) return null
    const plan = planGoogleSignupForm(v.companyName, "on")
    return plan.ok ? { companyName: plan.companyName, termsVersion: v.termsVersion, exp: v.exp } : null
  } catch { return null }
}

export const sessionSecret = (env = process.env) => env.AUTH_SECRET || env.NEXTAUTH_SECRET || undefined
