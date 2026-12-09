"use client"

import { useState, useTransition } from "react"
import { Button } from "@/components/ui/button"
import { setCompanyAiEnabled } from "@/lib/actions/ai-consent.actions"

export function CompanyAiSwitchCard({ enabled }: { enabled: boolean }) {
  const [state, setState] = useState(enabled)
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
      {error && <p className="text-rose-700 dark:text-rose-300" role="alert">{error}</p>}
    </div>
  )
}
