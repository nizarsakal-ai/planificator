"use client"

import { createContext, useContext, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Fuel, Loader2 } from "@/components/icons/icones"
import { Button } from "@/components/ui/button"
import { setAllEmployeesFuelTicketAccess, setEmployeeFuelTicketAccess } from "@/lib/actions/employee-access.actions"

/**
 * Coche « Ticket carburant / péage » dans la liste des employés (ADMIN / SUPER_ADMIN seulement, calcul serveur).
 * - "on" / "off" : fiche EMPLOYEE ou TEAM_LEADER, cochable ;
 * - "admin" : administrateur, accès d'office (case cochée, non modifiable).
 * La case n'autorise rien par elle-même : le serveur relit la coche à chaque lecture et à chaque envoi de ticket.
 */
export type FuelTicketState = "on" | "off" | "admin"

export interface FuelTicketAccessData {
  states: Record<string, FuelTicketState>
  /** Fiches chauffeur attitré d'un camion actif (accès à leur camion même sans la coche). */
  drivers: string[]
}

const FuelTicketContext = createContext<FuelTicketAccessData | null>(null)

export function FuelTicketAccessProvider({ value, children }: { value: FuelTicketAccessData | null; children: React.ReactNode }) {
  return <FuelTicketContext.Provider value={value}>{children}</FuelTicketContext.Provider>
}

export function FuelTicketToggle({ employeeId, fullName, compact = false }: { employeeId: string; fullName: string; compact?: boolean }) {
  const data = useContext(FuelTicketContext)
  const router = useRouter()
  const initial = data?.states[employeeId]
  const [checked, setChecked] = useState(initial === "on" || initial === "admin")
  const [pending, startTransition] = useTransition()
  if (!data || !initial) return null
  const isAdmin = initial === "admin"
  const isDriver = data.drivers.includes(employeeId)
  const id = `ticket-carburant-${employeeId}`

  const toggle = (next: boolean) => {
    setChecked(next)
    startTransition(async () => {
      const result = await setEmployeeFuelTicketAccess(employeeId, next)
      if ("error" in result) { setChecked(!next); toast.error(result.error); return }
      toast.success(next ? `Ticket carburant ouvert à ${fullName}.` : `Ticket carburant retiré à ${fullName}.`)
      router.refresh()
    })
  }

  const title = isAdmin
    ? "Administrateur : accès d'office à tous les véhicules"
    : checked
      ? "Peut envoyer un ticket carburant ou péage pour tous les véhicules actifs"
      : isDriver ? "Chauffeur attitré : tickets pour son camion seulement" : "Pas d'accès au ticket carburant"

  return (
    <label
      htmlFor={id}
      title={title}
      onClick={(e) => e.stopPropagation()}
      className={`relative z-10 inline-flex cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-0.5 text-[11px] font-medium ${
        checked ? "text-emerald-700" : "text-slate-500"
      } ${isAdmin ? "cursor-default opacity-80" : "hover:bg-slate-100"}`}
    >
      <input
        id={id}
        type="checkbox"
        className="h-3.5 w-3.5 accent-emerald-600"
        checked={checked}
        disabled={isAdmin || pending}
        onChange={(e) => toggle(e.target.checked)}
        aria-label={`Ticket carburant / péage pour ${fullName}`}
      />
      {pending ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> : <Fuel className="h-3 w-3" aria-hidden="true" />}
      <span>{compact ? "Ticket" : "Ticket carburant"}{!checked && isDriver ? " (son camion)" : ""}</span>
    </label>
  )
}

/** Bandeau au-dessus de la liste : compte des accès et coche de toutes les fiches actives en un clic. */
export function FuelTicketBulkBar({ activeCount, grantedCount }: { activeCount: number; grantedCount: number }) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const run = (enabled: boolean) => startTransition(async () => {
    if (!enabled && !window.confirm("Retirer le ticket carburant à tous les employés ? Les chauffeurs attitrés gardent l'accès à leur camion.")) return
    const result = await setAllEmployeesFuelTicketAccess(enabled)
    if ("error" in result) { toast.error(result.error); return }
    toast.success(enabled ? `Ticket carburant ouvert à ${result.count} employé(s).` : `Ticket carburant retiré à ${result.count} employé(s).`)
    router.refresh()
  })
  const all = activeCount > 0 && grantedCount >= activeCount
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
      <div className="flex items-center gap-2 text-sm text-slate-700">
        <Fuel className="h-4 w-4 text-emerald-600" aria-hidden="true" />
        <span>
          <span className="font-semibold">Ticket carburant / péage</span> : {grantedCount} sur {activeCount} employé(s) actif(s).
          <span className="text-slate-500"> Une fiche cochée peut envoyer un ticket pour tous les véhicules actifs.</span>
        </span>
      </div>
      <div className="flex items-center gap-2">
        {grantedCount > 0 && (
          <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => run(false)}>Tout décocher</Button>
        )}
        {!all && (
          <Button type="button" size="sm" disabled={pending} onClick={() => run(true)} className="bg-pf-primary hover:bg-pf-primary/90">
            {pending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}Tout cocher
          </Button>
        )}
      </div>
    </div>
  )
}
