import Link from "next/link"
import {
  BedDouble, CalendarClock, CalendarOff, ClipboardCheck, HardHat, MapPin, Truck, UserCheck, Users,
} from "@/components/icons/icones"
import { PANEL, PILL } from "@/components/dashboard/DashboardBlocks"
import type { TodayRow, TodoItem, TodoKind } from "@/lib/dashboard/today-board"
import { cn } from "@/lib/utils"

const ROW = "outline-none transition-colors hover:bg-pf-primary-soft/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-pf-primary/60 motion-reduce:transition-none"
const HEADER = "flex min-h-[52px] items-center justify-between gap-3 border-b border-pf-line px-4 py-2.5"

const STATUS = {
  CONFIRMED: { tone: "ok", label: "Confirmé" },
  PENDING: { tone: "wait", label: "En attente" },
  REFUSED: { tone: "ko", label: "Refusé" },
} as const

const TODO_ICONS: Readonly<Record<TodoKind, React.ElementType>> = {
  absences: CalendarOff,
  logements: BedDouble,
  sejours: BedDouble,
  vehicules: Truck,
  presences: UserCheck,
  echeances: CalendarClock,
  remplacements: Users,
}

/** Premier bloc de l'accueil de gestion : chantiers du jour à gauche, liste « À régler » à droite. Rendu serveur. */
export function TodayBoard({ today, todo }: { today: TodayRow[]; todo: TodoItem[] }) {
  return (
    <div className="grid grid-cols-1 items-start gap-3.5 xl:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)]">
      <section aria-labelledby="accueil-jour" className={cn(PANEL, "overflow-hidden")}>
        <div className={HEADER}>
          <h2 id="accueil-jour" className="text-[15px] font-bold text-pf-ink">Aujourd&apos;hui sur le terrain</h2>
          <Link href="/planning" className="shrink-0 rounded-sm text-[13px] font-bold text-pf-primary-ink outline-none hover:underline focus-visible:ring-2 focus-visible:ring-pf-primary/60">Voir le planning</Link>
        </div>
        {today.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-pf-muted">Aucun chantier prévu aujourd&apos;hui.</p>
        ) : (
          <ul className="divide-y divide-pf-line">
            {today.map((row) => (
              <li key={row.id}>
                <Link
                  href={`/chantiers/${row.worksiteId}`}
                  className={cn(ROW, "grid grid-cols-[34px_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 px-4 py-3 md:grid-cols-[34px_minmax(0,1.2fr)_minmax(0,1fr)_92px]")}
                >
                  <span className="grid h-[34px] w-[34px] place-items-center rounded-md bg-pf-primary-soft text-pf-primary-ink">
                    <HardHat className="h-[18px] w-[18px]" aria-hidden="true" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-bold text-pf-ink [overflow-wrap:anywhere] md:truncate">{row.worksiteName}</span>
                    {row.address && <Detail icon={MapPin}>{row.address}</Detail>}
                  </span>
                  <span className="col-span-2 col-start-2 row-start-2 min-w-0 md:col-span-1 md:col-start-3 md:row-start-1">
                    <Detail icon={Users}>{row.teamName} · {row.people} personne{row.people > 1 ? "s" : ""}</Detail>
                    <Detail icon={Truck}>{row.vehicle ?? "Sans véhicule"}</Detail>
                  </span>
                  <span className={cn("col-start-3 row-start-1 justify-self-end whitespace-nowrap rounded px-2 py-1 text-[11.5px] font-bold md:col-start-4", PILL[STATUS[row.status].tone])}>
                    {STATUS[row.status].label}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="accueil-a-regler" className={cn(PANEL, "overflow-hidden")}>
        <div className={HEADER}>
          <h2 id="accueil-a-regler" className="text-[15px] font-bold text-pf-ink">À régler</h2>
          {todo.length > 0 && <span className="rounded bg-pf-primary px-2 py-0.5 text-[13px] font-bold text-white tabular-nums">{todo.length}</span>}
        </div>
        {todo.length === 0 ? (
          <p className="flex items-center justify-center gap-2 px-4 py-8 text-sm text-pf-muted">
            <ClipboardCheck className="h-4 w-4 text-pf-accent-ink" aria-hidden="true" /> Tout est à jour.
          </p>
        ) : (
          <ul className="divide-y divide-pf-line">
            {todo.map((item) => {
              const Icon = TODO_ICONS[item.kind]
              return (
                <li key={item.kind}>
                  <Link href={item.href} className={cn(ROW, "flex items-center gap-3 px-4 py-3")}>
                    <span className="grid h-[34px] w-[34px] shrink-0 place-items-center rounded-md bg-pf-primary-soft text-pf-primary-ink">
                      <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-bold text-pf-ink">{item.text}</span>
                      <span className="block truncate text-[12.5px] text-pf-muted">{item.hint}</span>
                    </span>
                    <span className="shrink-0 rounded-md border border-pf-line bg-pf-card px-2.5 py-1.5 text-[13px] font-semibold text-pf-ink">{item.action}</span>
                  </Link>
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </div>
  )
}

function Detail({ icon: Icon, children }: { icon: React.ElementType; children: React.ReactNode }) {
  return (
    <span className="mt-0.5 flex min-w-0 items-start gap-1.5 text-[12.5px] md:items-center text-pf-muted">
      <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0 md:mt-0" aria-hidden="true" />
      <span className="min-w-0 [overflow-wrap:anywhere] md:truncate">{children}</span>
    </span>
  )
}
