"use client"

import { createContext, useContext, type ReactNode } from "react"

export type DossierSummary = {
  received: number
  required: number
  next: { label: string; daysLeft: number; status: "EXPIRED" | "EXPIRING" | "OK" } | null
}

const Ctx = createContext<Record<string, DossierSummary> | null>(null)

export function DossierSummaryProvider({ value, children }: { value: Record<string, DossierSummary> | null; children: ReactNode }) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

/** « Dossier 5/6 » et l'échéance la plus proche si elle est expirée ou proche (texte, jamais la couleur seule). */
export function DossierBadge({ employeeId }: { employeeId: string }) {
  const s = useContext(Ctx)?.[employeeId]
  if (!s) return null
  const complete = s.received >= s.required
  const alert = s.next && s.next.status !== "OK" ? s.next : null
  return (
    <span className="relative z-10 flex flex-wrap items-center justify-center gap-1">
      <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium ${complete ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}`}>
        Dossier {s.received}/{s.required}
      </span>
      {alert && (
        <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium ${alert.status === "EXPIRED" ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-800"}`}>
          {alert.label} · {alert.status === "EXPIRED" ? "expiré" : alert.daysLeft === 0 ? "aujourd'hui" : `${alert.daysLeft} j`}
        </span>
      )}
    </span>
  )
}
