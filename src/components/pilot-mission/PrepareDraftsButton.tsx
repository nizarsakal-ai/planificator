"use client"
// Planificator Pilote, lot S4 : prépare les brouillons de factures du mois suivant (rien n'est émis ni envoyé).
import { useTransition } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { preparePilotDrafts } from "@/lib/actions/pilot-subscription.actions"

export function PrepareDraftsButton({ label, disabled }: { label: string; disabled: boolean }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const run = () => start(async () => {
    const r = await preparePilotDrafts()
    if (!r.ok) { toast.error(r.error); return }
    const { created, already, failed } = r.summary
    if (created > 0) toast.success(`${created} brouillon${created > 1 ? "s" : ""} de facture préparé${created > 1 ? "s" : ""} : à relire dans Factures.`)
    else if (failed.length === 0) toast.info(already > 0 ? "Les brouillons de ce mois sont déjà préparés." : "Aucun abonnement à facturer ce mois-ci.")
    for (const f of failed) toast.error(`${f.company} : ${f.error}`)
    router.refresh()
  })
  return <button type="button" onClick={run} disabled={pending || disabled} className="rounded-md bg-slate-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-50">{pending ? "Préparation…" : label}</button>
}
