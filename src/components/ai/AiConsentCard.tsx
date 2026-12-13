"use client"

import { useState, useTransition } from "react"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { setOwnAiConsent } from "@/lib/actions/ai-consent.actions"

/** Texte d'information affiché avant l'accord (Apple 5.1.2). Partagé par Mon profil et l'assistant. */
export function AiConsentInfo() {
  return (
    <div className="space-y-2 text-sm text-slate-600 dark:text-slate-300">
      <p>
        Certaines fonctions envoient des données au service d&apos;intelligence artificielle <strong>Anthropic</strong>{" "}
        (société américaine) : l&apos;assistant, la lecture automatique des factures, des relevés bancaires et des e-mails de
        consultation.
      </p>
      <ul className="list-disc space-y-1 pl-5">
        <li>Seules les données utiles à la demande sont envoyées (texte de la question, document lu, données de planning).</li>
        <li>Anthropic ne s&apos;en sert pas pour entraîner ses modèles et les garde au plus 30 jours.</li>
        <li>Les propositions de l&apos;IA sont toujours vérifiées par une personne avant d&apos;être appliquées.</li>
        <li>Vous pouvez retirer votre accord à tout moment dans Mon profil.</li>
      </ul>
      <p>
        Détails dans la <Link href="/confidentialite" className="underline">politique de confidentialité</Link>.
      </p>
    </div>
  )
}

export function AiConsentControls({ consented, onChange }: { consented: boolean; onChange?: (consented: boolean) => void }) {
  const [state, setState] = useState(consented)
  const [error, setError] = useState("")
  const [pending, startTransition] = useTransition()

  function apply(accept: boolean) {
    setError("")
    startTransition(async () => {
      try {
        const res = await setOwnAiConsent(accept)
        if (!res.ok) { setError(res.error); return }
        setState(accept)
        onChange?.(accept)
      } catch {
        setError("L'enregistrement n'a pas abouti. Vérifiez votre connexion et réessayez.")
      }
    })
  }

  return (
    <div className="space-y-2">
      {state ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm font-medium text-emerald-700 dark:text-emerald-300">Vous avez donné votre accord.</p>
          <Button type="button" variant="outline" disabled={pending} onClick={() => apply(false)}>Retirer mon accord</Button>
        </div>
      ) : (
        <Button type="button" disabled={pending} onClick={() => apply(true)}>J&apos;accepte d&apos;utiliser l&apos;IA</Button>
      )}
      {error && <p className="text-sm text-rose-700 dark:text-rose-300" role="alert">{error}</p>}
    </div>
  )
}
