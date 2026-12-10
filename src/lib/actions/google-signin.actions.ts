"use server"
// Heures RH, lot 19 : bouton « Continuer avec Google » de la page de connexion. Sans effet si la connexion Google est
// éteinte (GOOGLE_SIGNIN_ENABLED absent ou client OAuth manquant). Après la connexion, le retour sur /login renvoie
// chacun vers son espace selon son rôle (règle de la page de connexion).
import { redirect } from "next/navigation"
import { signIn } from "@/auth"
import { isGoogleSignInEnabled } from "@/lib/auth/google-signin"

export async function signInWithGoogleAction(): Promise<void> {
  if (!isGoogleSignInEnabled()) redirect("/login")
  await signIn("google", { redirectTo: "/login" })
}
