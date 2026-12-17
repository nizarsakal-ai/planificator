"use client"

import { useState, useTransition } from "react"
import { toast } from "sonner"
import { setHrDocumentExpiryAction } from "@/lib/actions/hr-dossier.actions"

/** Date de fin de validité d'une pièce : enregistrée dès qu'on la change, la relance suit toute seule. */
export function DocumentExpiryField({ documentId, value, label }: { documentId: string; value: string | null; label: string }) {
  const [current, setCurrent] = useState(value ?? "")
  const [pending, start] = useTransition()
  const save = (next: string) => {
    if (next === (value ?? "")) return
    start(async () => {
      const res = await setHrDocumentExpiryAction(documentId, next)
      if (res.ok) toast.success(next ? "Date enregistrée, la relance est programmée." : "Date retirée.")
      else { toast.error(res.error ?? "Enregistrement impossible."); setCurrent(value ?? "") }
    })
  }
  return (
    <input
      type="date"
      aria-label={`Fin de validité : ${label}`}
      value={current}
      disabled={pending}
      onChange={(e) => setCurrent(e.target.value)}
      onBlur={(e) => save(e.target.value)}
      className="h-7 rounded-md border border-slate-200 bg-white px-1.5 text-xs text-slate-700 disabled:opacity-60"
    />
  )
}
