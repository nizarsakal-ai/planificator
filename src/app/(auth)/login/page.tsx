import type { Metadata } from "next"
import { LoginExperience } from "@/components/auth/LoginExperience"
import { GOOGLE_SIGNIN_ERROR_PARAM, isGoogleSignInEnabled } from "@/lib/auth/google-signin"
import { signInWithGoogleAction } from "@/lib/actions/google-signin.actions"

export const metadata: Metadata = {
  title: "Connexion",
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams
  // Lot 19 : bouton Google seulement si la connexion Google est allumée ; message générique après un refus.
  return <LoginExperience googleAction={isGoogleSignInEnabled() ? signInWithGoogleAction : undefined} googleRefused={params.erreur === GOOGLE_SIGNIN_ERROR_PARAM} />
}
