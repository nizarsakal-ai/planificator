"use client"

import { usePathname } from "next/navigation"

/** Identité de la société active, résolue côté serveur par le layout. Sur le tableau de bord, le logo est dans le bandeau. */
export function CompanyBrand({ name, logo }: { name: string; logo: string | null }) {
  const pathname = usePathname()
  if (!logo || pathname === "/dashboard") return null
  return (
    <div className="mb-6 flex flex-wrap items-center gap-4 rounded-lg border border-pf-line bg-pf-card px-4 py-3 text-pf-ink" aria-label="Société active">
      {/* Fichier PNG validé et enregistré par le serveur, sans chargement externe. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img data-company-logo="" src={logo} alt={`Logo ${name}`} className="h-16 w-40 rounded-[10px] object-contain p-1.5" style={{ backgroundColor: "#ffffff" }} />
      <p className="text-base font-semibold text-pf-ink">{name}</p>
    </div>
  )
}
