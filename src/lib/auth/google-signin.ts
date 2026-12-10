/**
 * Heures RH, lot 19 : connexion avec Google, pour les comptes qui existent déjà dans Planificator.
 *
 * - Éteinte par défaut : il faut GOOGLE_SIGNIN_ENABLED="true" ET le client OAuth Google déjà utilisé par l'application
 *   (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET), auquel l'adresse de retour `/api/auth/callback/google` doit être ajoutée
 *   dans la console Google Cloud.
 * - Google ne crée jamais de compte : il prouve seulement l'adresse e-mail. L'adresse doit être vérifiée par Google, et
 *   un compte Planificator actif doit déjà porter cette adresse ; les mêmes contrôles que la connexion par mot de passe
 *   s'appliquent ensuite (compte actif, accès à une société active).
 * - Aucune donnée Google n'est gardée : ni jeton, ni photo, ni identifiant Google. Seule la date de dernière connexion
 *   est mise à jour, comme pour la connexion par mot de passe.
 */
type Env = Record<string, string | undefined>

export const GOOGLE_SIGNIN_FLAG_NAME = "GOOGLE_SIGNIN_ENABLED"
/** Paramètre d'erreur de la page de connexion après un refus (le motif précis n'est jamais montré). */
export const GOOGLE_SIGNIN_ERROR_PARAM = "google"
export const GOOGLE_SIGNIN_ERROR_MESSAGE =
  "Connexion avec Google impossible : aucun compte actif n'utilise cette adresse Google. Connectez-vous avec votre e-mail et votre mot de passe, ou demandez à votre administrateur l'adresse enregistrée pour vous."
/** Marqueur interne d'un refus : jamais un identifiant de compte réel (les identifiants sont des cuid). */
export const GOOGLE_REFUSED_ID = "google-refused"

export function isGoogleSignInEnabled(env: Env = process.env): boolean {
  return env[GOOGLE_SIGNIN_FLAG_NAME] === "true" && Boolean(env.GOOGLE_CLIENT_ID?.trim()) && Boolean(env.GOOGLE_CLIENT_SECRET?.trim())
}

export type GoogleRefusal = "GOOGLE_EMAIL_UNVERIFIED" | "GOOGLE_NO_EMAIL" | "GOOGLE_SIGNUP_FAILED"
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,255}$/

/** Adresse prouvée par Google : présente, bien formée, et vérifiée par Google (`email_verified` vaut exactement true). */
export function planGoogleEmail(profile: { email?: unknown; email_verified?: unknown } | null | undefined): { ok: true; email: string } | { ok: false; reason: GoogleRefusal } {
  const email = typeof profile?.email === "string" ? profile.email.trim().toLowerCase() : ""
  if (!email || !EMAIL.test(email)) return { ok: false, reason: "GOOGLE_NO_EMAIL" }
  if (profile?.email_verified !== true) return { ok: false, reason: "GOOGLE_EMAIL_UNVERIFIED" }
  return { ok: true, email }
}
