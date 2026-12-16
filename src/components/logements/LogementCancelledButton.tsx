"use client"

import { useState } from "react"
import { Loader2, X } from "@/components/icons/icones"
import { toast } from "sonner"
import { useRouter } from "next/navigation"
import { markLogementCancelled } from "@/lib/actions/logement.actions"

/** Deux clics : le second confirme que l'hébergeur a bien annulé. */
export function LogementCancelledButton({ id }: { id: string }) {
  const router = useRouter()
  const [confirm, setConfirm] = useState(false)
  const [loading, setLoading] = useState(false)

  async function handleClick() {
    if (!confirm) { setConfirm(true); return }
    setLoading(true)
    try {
      const result = await markLogementCancelled(id)
      if (result.error) { toast.error(result.error); return }
      toast.success("Réservation notée annulée.")
      router.refresh()
    } catch {
      toast.error("Erreur serveur : réservation non modifiée.")
    } finally {
      setLoading(false)
      setConfirm(false)
    }
  }

  return (
    <button
      type="button"
      onClick={() => void handleClick()}
      onBlur={() => setTimeout(() => setConfirm(false), 200)}
      disabled={loading}
      title="À cliquer quand l'hébergeur a confirmé l'annulation"
      className={`flex items-center gap-1 rounded px-2 py-1 text-xs transition-colors ${confirm ? "bg-red-100 text-red-700 hover:bg-red-200" : "text-slate-500 hover:text-red-600"}`}
    >
      {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <X className="h-3.5 w-3.5" />}
      {confirm ? "L'hébergeur a confirmé ?" : "Réservation annulée"}
    </button>
  )
}
