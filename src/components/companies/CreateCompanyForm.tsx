"use client"
// Lot 21 : créer une entreprise supplémentaire depuis son compte (nom + CGU).
import Link from "next/link"
import { useActionState } from "react"
import { createMyCompanyAction } from "@/lib/actions/my-companies.actions"

export function CreateCompanyForm() {
  const [state, formAction, pending] = useActionState(createMyCompanyAction, undefined)
  return (
    <form action={formAction} className="space-y-3">
      <div className="space-y-1.5">
        <label htmlFor="newCompanyName" className="text-sm font-medium text-pf-ink">Nom de la nouvelle entreprise</label>
        <input id="newCompanyName" name="companyName" required minLength={2} maxLength={120}
          className="h-10 w-full rounded-md border border-pf-line bg-pf-card px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-pf-primary/60" />
      </div>
      <div className="flex items-start gap-2">
        <input id="newCompanyTerms" name="acceptTerms" type="checkbox" required className="mt-0.5 h-4 w-4 shrink-0 accent-pf-primary" />
        <label htmlFor="newCompanyTerms" className="text-sm leading-snug text-pf-muted">
          J&apos;accepte les{" "}
          <Link href="/cgu" target="_blank" className="text-pf-primary-ink underline">conditions générales d&apos;utilisation</Link>{" "}
          et l&apos;
          <Link href="/accord-sous-traitance" target="_blank" className="text-pf-primary-ink underline">accord de sous-traitance des données</Link>
          , au nom de cette entreprise.
        </label>
      </div>
      {state?.error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{state.error}</p>}
      <button type="submit" disabled={pending}
        className="h-10 rounded-md bg-pf-primary px-4 text-sm font-semibold text-white hover:bg-pf-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pf-primary/60 disabled:opacity-60">
        {pending ? "Création…" : "Créer l'entreprise"}
      </button>
    </form>
  )
}
