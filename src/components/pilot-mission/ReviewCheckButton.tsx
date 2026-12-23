"use client"

import { useTransition } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Loader2 } from "@/components/icons/icones"
import { markReviewChecked } from "@/lib/actions/pilot-review.actions"

/** Planificator Pilote S2 : bouton « Vérifié » d'une ligne de la file de contrôle. */
export function ReviewCheckButton({ companyId, kind, targetId, version, label }: { companyId: string; kind: string; targetId: string; version: string; label: string }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  return (
    <button
      type="button"
      disabled={pending}
      aria-label={`Marquer comme vérifié : ${label}`}
      onClick={() => start(async () => {
        try {
          const r = await markReviewChecked({ companyId, kind, targetId, version })
          if ("error" in r) toast.error(r.error)
          else { toast.success("Marqué comme vérifié."); router.refresh() }
        } catch { toast.error("Erreur serveur : rien n'a été enregistré.") }
      })}
      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-300 px-3 py-1 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-60"
    >
      {pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}Vérifié
    </button>
  )
}
