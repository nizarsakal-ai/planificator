/**
 * Lot 20 : créer son entreprise avec Google. Le nom de l'entreprise et l'acceptation des CGU sont saisis avant de
 * partir chez Google ; ils reviennent dans un cookie signé (HMAC avec le secret de session), valable 10 minutes,
 * lu une seule fois au retour. Sans cookie valide, Google ne crée jamais rien (règle du lot 19).
 */
import { createHmac, timingSafeEqual } from "node:crypto"
import { LEGAL_TERMS_VERSION } from "@/lib/legal/legal-documents"
import { planCompanyForm } from "@/lib/auth/company-signup"

export const GOOGLE_SIGNUP_COOKIE = "pf_google_signup"
export const GOOGLE_SIGNUP_TTL_SECONDS = 600

export type GoogleSignupIntent = { companyName: string; termsVersion: string; exp: number }

/** Même règle que toute création d'entreprise (lot 21 : partagée). */
export const planGoogleSignupForm = planCompanyForm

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
