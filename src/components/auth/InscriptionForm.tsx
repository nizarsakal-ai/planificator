"use client"

import { useActionState, useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { signIn } from "next-auth/react"
import { registerCompany } from "@/lib/actions/register.actions"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Loader2 } from "@/components/icons/icones"
import { PlanificatorMark } from "@/components/brand/PlanificatorLogo"

type GoogleSignupAction = (prev: { error?: string } | undefined, formData: FormData) => Promise<{ error?: string } | undefined>

/** Lot 20 : `googleAction` (fournie par la page si la connexion Google est allumée) ajoute « Créer avec Google ». */
export function InscriptionForm({ googleAction }: { googleAction?: GoogleSignupAction } = {}) {
  const router  = useRouter()
  const [error,   setError]   = useState("")
  const [loading, setLoading] = useState(false)

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setLoading(true)
    setError("")

    const form     = e.currentTarget
    const formData = new FormData(form)

    const password  = formData.get("password")  as string
    const confirm   = formData.get("confirm")   as string
    if (password !== confirm) {
      setError("Les mots de passe ne correspondent pas.")
      setLoading(false)
      return
    }

    const result = await registerCompany(formData)
    if (result.error) {
      setError(result.error)
      setLoading(false)
      return
    }

    // Connexion automatique après création
    const signInResult = await signIn("credentials", {
      email:    formData.get("email")    as string,
      password: formData.get("password") as string,
      redirect: false,
    })

    if (signInResult?.error) {
      router.push("/login")
    } else {
      router.push("/onboarding")
    }
  }

  return (
    <div className="w-full max-w-md">
      {/* Branding */}
      <div className="text-center mb-8">
        <PlanificatorMark className="mx-auto mb-4 h-14 w-14" />
        <h1 className="text-3xl font-bold text-slate-900">Planificator</h1>
        <p className="text-slate-500 mt-1 text-sm">Créez votre espace en quelques secondes</p>
      </div>

      {/* Formulaire */}
      <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-8">
        <h2 className="text-xl font-semibold text-slate-800 mb-1">Créer mon entreprise</h2>
        <p className="text-sm text-slate-500 mb-6">Gratuit · Aucune carte requise</p>

        <form method="post" onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="companyName" className="text-sm text-slate-700">Nom de l&apos;entreprise</Label>
            <Input
              id="companyName"
              name="companyName"
              placeholder="Ex: BTP Dupont & Fils"
              required
              className="h-10"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="adminName" className="text-sm text-slate-700">Votre nom complet</Label>
            <Input
              id="adminName"
              name="adminName"
              placeholder="Jean Dupont"
              required
              className="h-10"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="email" className="text-sm text-slate-700">Email professionnel</Label>
            <Input
              id="email"
              name="email"
              type="email"
              placeholder="jean@dupont-btp.fr"
              required
              className="h-10"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="password" className="text-sm text-slate-700">Mot de passe</Label>
            <Input
              id="password"
              name="password"
              type="password"
              placeholder="8 caractères minimum"
              required
              minLength={8}
              className="h-10"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="confirm" className="text-sm text-slate-700">Confirmer le mot de passe</Label>
            <Input
              id="confirm"
              name="confirm"
              type="password"
              placeholder="Répétez le mot de passe"
              required
              className="h-10"
            />
          </div>

          {/* Lot 2a juridique : acceptation des CGU et de l'accord de sous-traitance, vérifiée aussi côté serveur. */}
          <div className="flex items-start gap-2 pt-1">
            <input
              id="acceptTerms"
              name="acceptTerms"
              type="checkbox"
              required
              className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 accent-pf-primary"
            />
            <label htmlFor="acceptTerms" className="text-sm leading-snug text-slate-600">
              J&apos;accepte les{" "}
              <Link href="/cgu" target="_blank" className="text-pf-primary-ink underline">conditions générales d&apos;utilisation</Link>{" "}
              et l&apos;
              <Link href="/accord-sous-traitance" target="_blank" className="text-pf-primary-ink underline">accord de sous-traitance des données</Link>
              , au nom de mon entreprise. J&apos;ai lu la{" "}
              <Link href="/confidentialite" target="_blank" className="text-pf-primary-ink underline">politique de confidentialité</Link>.
            </label>
          </div>

          {error && (
            <p className="text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2">{error}</p>
          )}

          <Button
            type="submit"
            disabled={loading}
            className="w-full bg-pf-primary hover:bg-pf-primary/90 text-white h-10 mt-2"
          >
            {loading ? (
              <>
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                Création en cours…
              </>
            ) : (
              "Créer mon espace"
            )}
          </Button>
        </form>

        {googleAction && <GoogleSignup action={googleAction} />}
      </div>

      <p className="text-center text-xs text-slate-400 mt-6">
        Déjà un compte ?{" "}
        <Link href="/login" className="text-pf-primary-ink underline">
          Se connecter
        </Link>
      </p>
    </div>
  )
}

/** Lot 20 : créer son entreprise avec Google. Google fournit l'adresse (vérifiée) et le nom ; aucun mot de passe. */
function GoogleSignup({ action }: { action: GoogleSignupAction }) {
  const [state, formAction, pending] = useActionState(action, undefined)
  return (
    <section aria-labelledby="google-signup-title" className="mt-6 border-t border-slate-200 pt-6">
      <h3 id="google-signup-title" className="text-sm font-semibold text-slate-800">Ou créer mon entreprise avec Google</h3>
      <p className="mt-1 text-xs text-slate-500">Votre adresse Google devient votre identifiant ; pas de mot de passe à choisir.</p>
      <form action={formAction} className="mt-4 space-y-3">
        <div className="space-y-1.5">
          <Label htmlFor="googleCompanyName" className="text-sm text-slate-700">Nom de l&apos;entreprise</Label>
          <Input id="googleCompanyName" name="companyName" required minLength={2} maxLength={120} className="h-10" />
        </div>
        <div className="flex items-start gap-2">
          <input id="googleAcceptTerms" name="acceptTerms" type="checkbox" required className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 accent-pf-primary" />
          <label htmlFor="googleAcceptTerms" className="text-sm leading-snug text-slate-600">
            J&apos;accepte les{" "}
            <Link href="/cgu" target="_blank" className="text-pf-primary-ink underline">conditions générales d&apos;utilisation</Link>{" "}
            et l&apos;
            <Link href="/accord-sous-traitance" target="_blank" className="text-pf-primary-ink underline">accord de sous-traitance des données</Link>
            , au nom de mon entreprise. J&apos;ai lu la{" "}
            <Link href="/confidentialite" target="_blank" className="text-pf-primary-ink underline">politique de confidentialité</Link>.
          </label>
        </div>
        {state?.error && <p role="alert" className="text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2">{state.error}</p>}
        <button type="submit" disabled={pending} className="flex h-10 w-full items-center justify-center rounded-md border border-slate-300 bg-white text-sm font-semibold text-slate-800 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pf-primary/60 disabled:opacity-60">
          {pending ? "Redirection vers Google…" : "Continuer avec Google"}
        </button>
      </form>
    </section>
  )
}
