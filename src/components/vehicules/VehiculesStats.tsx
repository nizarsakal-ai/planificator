import { Archive, CheckCircle2, Layers, Truck, UserCheck } from "@/components/icons/icones"
import type { VehicleStats } from "@/lib/vehicules/vehicules-view"

const TILES: {
  key: keyof VehicleStats
  label: string
  Icon: typeof Truck
}[] = [
  { key: "total", label: "Total", Icon: Truck },
  { key: "active", label: "Actifs", Icon: CheckCircle2 },
  { key: "assigned", label: "Affectés", Icon: UserCheck },
  { key: "withoutTeam", label: "Sans équipe", Icon: Layers },
  { key: "archived", label: "Archivés", Icon: Archive },
]

/** Indicateurs synthétiques du parc (calculés sur tous les véhicules du tenant, indépendamment des filtres). */
export function VehiculesStats({ stats }: { stats: VehicleStats }) {
  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
      {TILES.map(({ key, label, Icon }) => (
        <div
          key={key}
          className="flex items-center gap-3 rounded-lg border border-pf-line bg-white px-3.5 py-2.5 last:col-span-2 sm:last:col-span-1"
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
