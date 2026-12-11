"use server"
// Heures RH, lot 19 : bouton « Continuer avec Google » de la page de connexion. Sans effet si la connexion Google est
// éteinte (GOOGLE_SIGNIN_ENABLED absent ou client OAuth manquant). Après la connexion, le retour sur /login renvoie
// chacun vers son espace selon son rôle (règle de la page de connexion).
import { cookies } from "next/headers"
import { redirect } from "next/navigation"
import { signIn } from "@/auth"
import { isGoogleSignInEnabled } from "@/lib/auth/google-signin"
import { GOOGLE_SIGNUP_COOKIE, GOOGLE_SIGNUP_TTL_SECONDS, planGoogleSignupForm, sessionSecret, signGoogleSignupIntent } from "@/lib/auth/google-signup"

export async function signInWithGoogleAction(): Promise<void> {
  if (!isGoogleSignInEnabled()) redirect("/login")
  await signIn("google", { redirectTo: "/login" })
}

/** Lot 20 : « Créer mon entreprise avec Google » — nom et CGU vérifiés ici, puis départ chez Google. */
export async function startGoogleSignupAction(_prev: { error?: string } | undefined, formData: FormData): Promise<{ error?: string } | undefined> {
  if (!isGoogleSignInEnabled()) redirect("/inscription")
  const plan = planGoogleSignupForm(formData.get("companyName"), formData.get("acceptTerms"))
  if (!plan.ok) return { error: plan.error }
  const secret = sessionSecret()
  if (!secret) return { error: "Inscription avec Google indisponible pour le moment." }
  ;(await cookies()).set(GOOGLE_SIGNUP_COOKIE, signGoogleSignupIntent(plan.companyName, secret), {
    httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: GOOGLE_SIGNUP_TTL_SECONDS,
  })
  await signIn("google", { redirectTo: "/onboarding" })
  return undefined
}
