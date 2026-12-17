"use client"

import { useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { pieceRequestBody } from "@/lib/hr-documents/dossier.core"

/** « Demander » : une demande de pièce dans l'espace privé du salarié (et un e-mail si le courrier RH est actif). */
export function RequestPieceButton({ employeeId, label }: { employeeId: string; label: string }) {
  const router = useRouter()
  const [sending, setSending] = useState(false)
  const key = useRef<string | null>(null)
  const send = async () => {
    if (sending) return
    setSending(true)
    key.current ??= crypto.randomUUID()
    try {
      const res = await fetch("/api/hr-documents/messages", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ employeeId, kind: "REQUEST", body: pieceRequestBody(label), key: key.current }),
      })
      if (!res.ok) throw new Error()
      key.current = null
      toast.success("Demande envoyée au salarié.")
      router.refresh()
    } catch {
      toast.error("Demande impossible pour le moment.")
    } finally {
      setSending(false)
    }
  }
  return (
    <button type="button" onClick={() => void send()} disabled={sending}
      className="rounded-md border border-pf-primary/30 px-2 py-0.5 text-xs font-medium text-pf-primary-ink hover:bg-pf-primary-soft disabled:opacity-60">
      {sending ? "Envoi…" : "Demander"}
    </button>
  )
}
