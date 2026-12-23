"use client"
// Planificator Pilote, lot S4 : offre et chantier de facturation d'une société cliente.
import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { savePilotSubscription } from "@/lib/actions/pilot-subscription.actions"

const OFFERS = [
  { value: "NONE", label: "Aucune" }, { value: "FACTURATION", label: "Facturation" }, { value: "PREPAIE", label: "Pré-paie" },
  { value: "FOURNISSEURS", label: "Fournisseurs" }, { value: "COMPLET", label: "Complet" },
]

export function SubscriptionRowForm({ companyId, companyName, offer, worksiteId, worksites }: {
  companyId: string; companyName: string; offer: string; worksiteId: string | null; worksites: { id: string; name: string; clientName: string }[]
}) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [o, setO] = useState(offer)
  const [w, setW] = useState(worksiteId ?? "")
  const dirty = o !== offer || (o !== "NONE" && w !== (worksiteId ?? ""))
  const save = () => start(async () => {
    const r = await savePilotSubscription({ clientCompanyId: companyId, offer: o, worksiteId: o === "NONE" ? null : w })
    if (!r.ok) { toast.error(r.error); return }
    toast.success(o === "NONE" ? `Abonnement de ${companyName} arrêté` : `Abonnement de ${companyName} enregistré`)
    router.refresh()
  })
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select aria-label={`Offre de ${companyName}`} value={o} onChange={(e) => setO(e.target.value)} disabled={pending} className="rounded-md border px-2 py-1 text-sm">
        {OFFERS.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}
      </select>
      {o !== "NONE" && (
        <select aria-label={`Chantier de facturation de ${companyName}`} value={w} onChange={(e) => setW(e.target.value)} disabled={pending} className="max-w-56 rounded-md border px-2 py-1 text-sm">
          <option value="">Chantier de facturation…</option>
          {worksites.map((x) => <option key={x.id} value={x.id}>{x.name} · {x.clientName}</option>)}
        </select>
      )}
      {dirty && <button type="button" onClick={save} disabled={pending || (o !== "NONE" && !w)} className="rounded-md bg-slate-900 px-3 py-1 text-sm text-white disabled:opacity-50">Enregistrer</button>}
    </div>
  )
}
