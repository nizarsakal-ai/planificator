"use client"

import { useState, useTransition } from "react"
import { Button } from "@/components/ui/button"
import { setCompanyAiConsentOnBehalf, setCompanyAiEnabled } from "@/lib/actions/ai-consent.actions"

export function CompanyAiSwitchCard({ enabled, consentOnBehalf, consentStale }: { enabled: boolean; consentOnBehalf: boolean; consentStale: boolean }) {
  const [state, setState] = useState(enabled)
  const [collective, setCollective] = useState(consentOnBehalf)
  const [error, setError] = useState("")
  const [pending, startTransition] = useTransition()

  function apply(next: boolean) {
    setError("")
    startTransition(async () => {
      try {
        const res = await setCompanyAiEnabled(next)
        if (!res.ok) { setError(res.error); return }
        setState(next)
      } catch {
        setError("L'enregistrement n'a pas abouti. Vérifiez votre connexion et réessayez.")
      }
    })
  }

  function applyCollective(next: boolean) {
    setError("")
    startTransition(async () => {
      try {
        const res = await setCompanyAiConsentOnBehalf(next)
        if (!res.ok) { setError(res.error); return }
        setCollective(next)
      } catch {
        setError("L'enregistrement n'a pas abouti. Vérifiez votre connexion et réessayez.")
      }
    })
  }

  return (
    <div className="space-y-3 text-sm">
      <p className="text-slate-600 dark:text-slate-300">
        Quand elles sont coupées, plus aucune donnée de la société n&apos;est envoyée au service d&apos;IA : assistant, lecture
        automatique des factures et des relevés, extraction des e-mails de consultation, tri des réservations.
      </p>
      <p className="font-medium">{state ? "Fonctions d'IA autorisées." : "Fonctions d'IA coupées."}</p>
      <Button type="button" variant={state ? "outline" : "default"} disabled={pending} onClick={() => apply(!state)}>
        {state ? "Couper l'IA pour la société" : "Autoriser l'IA pour la société"}
      </Button>
      <div className="space-y-2 border-t border-slate-200 pt-3 dark:border-slate-700">
        <p className="text-slate-600 dark:text-slate-300">
          <strong>Accord collectif.</strong> Par défaut, chaque utilisateur accepte l&apos;IA dans Mon profil. En enregistrant l&apos;accord
          de la société, vous acceptez, en tant qu&apos;administrateur, que les données des utilisateurs de la société soient envoyées au
          service d&apos;IA Anthropic : ils n&apos;ont alors plus à accepter un par un. Cet accord est daté et tracé à votre nom.
        </p>
        {!collective && consentStale && (
          <p className="text-amber-700 dark:text-amber-300" role="status">
            L&apos;accord collectif précédent ne vaut plus : le texte d&apos;information a changé. Renouvelez-le pour que les utilisateurs
            puissent de nouveau utiliser l&apos;IA sans accepter un par un.
          </p>
        )}
        <p className="font-medium">{collective ? "Accord collectif enregistré." : "Aucun accord collectif : chaque utilisateur accepte pour lui-même."}</p>
        <Button type="button" variant={collective ? "outline" : "default"} disabled={pending || (!state && !collective)} onClick={() => applyCollective(!collective)}>
          {collective ? "Retirer l'accord collectif" : "Donner l'accord de la société"}
        </Button>
      </div>
      {error && <p className="text-rose-700 dark:text-rose-300" role="alert">{error}</p>}
    </div>
  )
}
