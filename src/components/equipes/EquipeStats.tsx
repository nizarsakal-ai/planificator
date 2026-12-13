import { Layers, Truck, UserCheck, UserX } from "@/components/icons/icones"
import type { EquipeStats as EquipeStatsData } from "@/lib/equipes/equipes-view"

const TILES: {
  key: Exclude<keyof EquipeStatsData, "totalTeams">
  label: string
  Icon: typeof Layers
}[] = [
  { key: "activeTeams", label: "Équipes actives", Icon: Layers },
  { key: "assignedMembers", label: "Membres affectés", Icon: UserCheck },
  { key: "employeesWithoutTeam", label: "Employés sans équipe", Icon: UserX },
  { key: "teamsWithVehicle", label: "Équipes avec véhicule", Icon: Truck },
]

/** Indicateurs synthétiques — portent sur les équipes actives et les employés actifs. */
export function EquipeStats({ stats }: { stats: EquipeStatsData }) {
  return (
    <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4 min-[1168px]:grid-cols-2 2xl:grid-cols-4">
      {TILES.map(({ key, label, Icon }) => (
        <div key={key} className="flex items-center gap-3 rounded-lg border border-pf-line bg-white px-3.5 py-2.5">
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
