"use client"

import { signOut } from "next-auth/react"
import { PlanificatorMark } from "@/components/brand/PlanificatorLogo"

export function ClientHeader({ name }: { name: string }) {
  return (
    <header className="bg-pf-primary text-white px-6 py-4 flex items-center justify-between">
      <div className="flex items-center gap-3">
        <span className="grid h-9 w-9 place-items-center rounded-lg bg-white"><PlanificatorMark className="h-7 w-7" /></span>
        <div>
          <p className="font-bold text-sm leading-tight">Planificator</p>
          <p className="text-slate-400 text-[11px]">Portail client</p>
        </div>
      </div>
      <div className="flex items-center gap-4">
        <p className="text-sm text-slate-300">{name}</p>
        <button
          onClick={() => signOut({ callbackUrl: "/login" })}
          className="text-xs text-slate-400 hover:text-white transition-colors"
        >
          Déconnexion
        </button>
      </div>
    </header>
  )
}
