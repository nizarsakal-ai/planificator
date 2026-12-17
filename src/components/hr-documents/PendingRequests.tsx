"use client"
import { useEffect, useState } from "react"
import { callJson } from "./space-client"
import { requestedPiece } from "@/lib/hr-documents/dossier.core"

type Msg = { id: string; kind: "MESSAGE" | "REQUEST"; body: string; requestStatus: "OPEN" | "DONE" | null; authorSide: "HR" | "EMPLOYEE" }
export type PendingRequest = { id: string; label: string; category: string | null }

/** En tête de l'espace salarié : les pièces que les RH attendent, chacune avec un gros bouton pour l'envoyer. */
export function PendingRequests({ version, onAnswer }: { version: number; onAnswer: (r: PendingRequest) => void }) {
  const [items, setItems] = useState<PendingRequest[]>([])
  useEffect(() => {
    let live = true
    callJson<{ messages: Msg[] }>("/api/hr-documents/messages")
      .then((d) => {
        if (!live) return
        setItems(d.messages.filter((m) => m.kind === "REQUEST" && m.requestStatus === "OPEN" && m.authorSide === "HR").map((m) => {
          const piece = requestedPiece(m.body)
          return { id: m.id, label: piece?.label ?? m.body.slice(0, 80), category: piece?.category ?? null }
        }))
      })
      .catch(() => { if (live) setItems([]) })
    return () => { live = false }
  }, [version])
  if (items.length === 0) return null
  return (
    <div className="rounded-xl border border-amber-200 bg-amber-50 p-4">
      <h2 className="text-lg font-semibold text-slate-900">{items.length === 1 ? "Il vous manque 1 document" : `Il vous manque ${items.length} documents`}</h2>
      <p className="text-sm text-slate-600">Une photo prise avec votre téléphone suffit.</p>
      <ul className="mt-3 space-y-2">
        {items.map((r) => (
          <li key={r.id} className="flex items-center justify-between gap-3 rounded-lg bg-white p-3">
            <span className="text-sm font-medium text-slate-800">{r.label}</span>
            <button type="button" onClick={() => onAnswer(r)}
              className="shrink-0 rounded-lg bg-pf-primary px-4 py-2.5 text-sm font-semibold text-white hover:bg-pf-primary/90">
              Envoyer
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
