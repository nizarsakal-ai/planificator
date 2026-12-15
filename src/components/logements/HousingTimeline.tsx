import { HOUSING_NEED_MIN_KM, type HousingTimeline as Timeline, type TimelineCell } from "@/lib/housing/housing-needs"

const weekday = (iso: string) =>
  new Intl.DateTimeFormat("fr-FR", { weekday: "narrow", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`))
const dayNum = (iso: string) => Number(iso.slice(8, 10))
const isWeekend = (iso: string) => [0, 6].includes(new Date(`${iso}T00:00:00Z`).getUTCDay())
const longDay = (iso: string) =>
  new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`))

const STYLE: Record<TimelineCell["kind"], string> = {
  stay: "bg-emerald-100 text-emerald-900 border border-emerald-300 dark:bg-emerald-900/40 dark:text-emerald-100 dark:border-emerald-700",
  need: "bg-amber-50 text-amber-900 border border-dashed border-amber-400 dark:bg-amber-950/40 dark:text-amber-200 dark:border-amber-600",
  near: "bg-slate-100 text-slate-600 border border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700",
  none: "",
}
const TITLE: Record<TimelineCell["kind"], string> = {
  stay: "Logement réservé",
  need: "Chantier loin, sans logement",
  near: "Chantier proche, pas de logement nécessaire",
  none: "",
}

/** Suites de cases identiques (même genre, même libellé) : une barre par suite. */
function runs(cells: TimelineCell[]) {
  const out: { cell: TimelineCell; span: number; start: number }[] = []
  cells.forEach((c, i) => {
    const last = out[out.length - 1]
    if (last && !c.starts) last.span += 1
    else out.push({ cell: c, span: 1, start: i })
  })
  return out
}

/** Frise des deux prochaines semaines : où dort chaque équipe, et les nuits encore à réserver. */
export function HousingTimeline({ timeline }: { timeline: Timeline }) {
  const { dates, rows } = timeline
  if (rows.length === 0 || dates.length === 0) return null
  const cols = { gridTemplateColumns: `repeat(${dates.length}, minmax(0, 1fr))` }

  return (
    <section aria-labelledby="housing-timeline-title" className="rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="housing-timeline-title" className="text-sm font-semibold">Où dorment les équipes</h2>
        <ul className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
          <li className="flex items-center gap-1.5"><span className={`inline-block h-3 w-5 rounded ${STYLE.stay}`} />Logement réservé</li>
          <li className="flex items-center gap-1.5"><span className={`inline-block h-3 w-5 rounded ${STYLE.need}`} />À réserver</li>
          <li className="flex items-center gap-1.5"><span className={`inline-block h-3 w-5 rounded ${STYLE.near}`} />Chantier à moins de {HOUSING_NEED_MIN_KM} km</li>
        </ul>
      </div>

      <div className="mt-3 overflow-x-auto">
        <div className="min-w-[640px]">
          <div className="grid grid-cols-[9rem_minmax(0,1fr)] items-end gap-2">
            <div />
            <div className="grid text-center text-[11px] leading-tight text-slate-500" style={cols}>
              {dates.map((d, i) => (
                <div key={d} className={`${isWeekend(d) ? "text-slate-400" : ""} ${i === 0 ? "font-semibold text-slate-800 dark:text-slate-100" : ""}`}>
                  <div className="uppercase">{weekday(d)}</div>
                  <div>{dayNum(d)}</div>
                </div>
              ))}
            </div>
          </div>

          <div className="mt-1 divide-y">
            {rows.map((row) => (
              <div key={row.teamId} className="grid grid-cols-[9rem_minmax(0,1fr)] items-center gap-2 py-1.5">
                <div className="truncate text-sm font-medium" title={row.teamName}>{row.teamName}</div>
                <div className="relative">
                  <div className="pointer-events-none absolute inset-0 grid" style={cols} aria-hidden>
                    {dates.map((d) => <div key={d} className={isWeekend(d) ? "bg-slate-50 dark:bg-slate-900/40" : ""} />)}
                  </div>
                  <div className="relative grid gap-y-0" style={cols}>
                    {runs(row.cells).map(({ cell, span, start }) =>
                      cell.kind === "none" ? (
                        <div key={start} style={{ gridColumn: `${start + 1} / span ${span}` }} className="h-7" />
                      ) : (
                        <div
                          key={start}
                          style={{ gridColumn: `${start + 1} / span ${span}` }}
                          className={`mx-px flex h-7 items-center overflow-hidden rounded-md px-1.5 text-[11px] font-medium ${STYLE[cell.kind]}`}
                          title={`${TITLE[cell.kind]} · ${cell.label ?? ""} · ${longDay(row.cells[start].date)}${span > 1 ? ` → ${longDay(row.cells[start + span - 1].date)}` : ""}`}
                        >
                          <span className="truncate">{cell.label}</span>
                        </div>
                      ),
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  )
}
