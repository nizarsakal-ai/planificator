import { InscriptionForm } from "@/components/auth/InscriptionForm"
import { isGoogleSignInEnabled } from "@/lib/auth/google-signin"
import { startGoogleSignupAction } from "@/lib/actions/google-signin.actions"

// Lot 20 : « Créer mon entreprise avec Google » seulement si la connexion Google est allumée.
export default function InscriptionPage() {
  return <InscriptionForm googleAction={isGoogleSignInEnabled() ? startGoogleSignupAction : undefined} />
}
