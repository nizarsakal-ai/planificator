"use client"

import { useState, useTransition } from "react"
import { toast } from "sonner"
import { useRouter } from "next/navigation"
import { XCircle, Loader2 } from "@/components/icons/icones"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { updateAssignmentStatus } from "@/lib/actions/chantier.actions"

interface Props {
  assignmentId: string
}

/** Une affectation est acceptée dès sa création : le chef d'équipe signale seulement un empêchement. */
export function AssignmentActions({ assignmentId }: Props) {
  const router = useRouter()
  const [, startTransition] = useTransition()
  const [open, setOpen]       = useState(false)
  const [reason, setReason]   = useState("")
  const [loading, setLoading] = useState(false)

  const send = () => {
    if (!reason.trim()) { toast.error("Indiquez la raison."); return }
    setLoading(true)
    startTransition(async () => {
      const res = await updateAssignmentStatus(assignmentId, "REFUSED", reason)
      setLoading(false)
      if (res?.error) { toast.error(res.error) } else {
        toast.success("C'est noté, le bureau est prévenu.")
        setOpen(false)
        setReason("")
        router.refresh()
      }
    })
  }

  if (!open) {
    return (
      <div className="mt-3 flex justify-end">
        <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-slate-500 hover:text-red-600" onClick={() => setOpen(true)}>
          <XCircle className="h-3.5 w-3.5" />
          <span className="ml-1.5">Je ne peux pas</span>
        </Button>
      </div>
    )
  }

  return (
    <div className="mt-3 space-y-2 rounded-lg border border-red-100 bg-red-50 p-3">
      <label htmlFor={`raison-${assignmentId}`} className="text-xs font-medium text-red-700">Pourquoi ? Le bureau sera prévenu.</label>
      <Input
        id={`raison-${assignmentId}`}
        placeholder="Ex. : véhicule en panne, équipe incomplète…"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        className="h-8 text-xs"
        autoFocus
      />
      <div className="flex gap-2">
        <Button size="sm" className="h-8 flex-1 bg-red-500 text-xs text-white hover:bg-red-600" onClick={send} disabled={loading}>
          {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Prévenir le bureau"}
        </Button>
        <Button size="sm" variant="ghost" className="h-8 text-xs" onClick={() => { setOpen(false); setReason("") }} disabled={loading}>
          Annuler
        </Button>
      </div>
    </div>
  )
}
