import { Archive, HardHat, ShieldCheck, UserCheck, Wrench } from "@/components/icons/icones"
import type { EmployeeStats } from "@/lib/employes/employes-view"

/** Tuiles neutres (charte graphique) ; les champs `tile` et `icon` ne sont plus utilisés à l'affichage. */
const TILES: {
  key: keyof EmployeeStats
  label: string
  Icon: typeof UserCheck
  tile: string
  icon: string
}[] = [
  { key: "active", label: "Employés actifs", Icon: UserCheck, tile: "border-blue-100 bg-blue-50/60", icon: "bg-blue-100 text-blue-600" },
  { key: "archived", label: "Employés archivés", Icon: Archive, tile: "border-orange-100 bg-orange-50/60", icon: "bg-orange-100 text-orange-600" },
  { key: "chefs", label: "Chefs d'équipe", Icon: ShieldCheck, tile: "border-violet-100 bg-violet-50/60", icon: "bg-violet-100 text-violet-600" },
  { key: "techniciens", label: "Techniciens / Monteurs", Icon: Wrench, tile: "border-emerald-100 bg-emerald-50/60", icon: "bg-emerald-100 text-emerald-600" },
  { key: "conducteurs", label: "Conducteurs de travaux", Icon: HardHat, tile: "border-amber-100 bg-amber-50/60", icon: "bg-amber-100 text-amber-600" },
]

/** Indicateurs synthétiques — les compteurs par fonction ne portent que sur les employés actifs. */
export function EmployeStats({ stats }: { stats: EmployeeStats }) {
  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
      {TILES.map(({ key, label, Icon }) => (
        <div
          key={key}
          className={`flex items-center gap-3 rounded-lg border border-pf-line bg-white px-3.5 py-2.5 last:col-span-2 sm:last:col-span-1`}
        >
          <Icon className="h-5 w-5 shrink-0 text-slate-500" aria-hidden="true" />
          <div className="flex min-w-0 flex-col-reverse">
            <dt className="truncate text-xs text-slate-500">{label}</dt>
            <dd className="text-xl font-bold tabular-nums leading-tight text-slate-900">{stats[key]}</dd>
          </div>
        </div>
      ))}
    </dl>
  )
}
