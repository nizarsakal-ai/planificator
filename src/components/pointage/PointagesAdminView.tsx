// Liste des pointages du jour. La carte des positions a été retirée (13/12/2026, avis Ordalie : minimisation) :
// les coordonnées GPS ne sont plus envoyées au navigateur ; l'écran Présences indique seulement « dans / hors zone ».

interface PointageEntry {
  id:          string
  date:        Date
  checkInAt:   Date | null
  checkOutAt:  Date | null
  employee:    { firstName: string; lastName: string; avatarUrl: string | null }
  worksite:    { name: string } | null
}

interface Props {
  pointages: PointageEntry[]
}

function fmt(d: Date | null) {
  if (!d) return "—"
  return new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit" }).format(new Date(d))
}

function duration(a: Date, b: Date) {
  const ms = new Date(b).getTime() - new Date(a).getTime()
  const h  = Math.floor(ms / 3600000)
  const m  = Math.floor((ms % 3600000) / 60000)
  return `${h}h${m.toString().padStart(2, "0")}`
}

function initials(firstName: string, lastName: string) {
  return `${firstName[0] ?? ""}${lastName[0] ?? ""}`.toUpperCase()
}

export function PointagesAdminView({ pointages }: Props) {
  return (
    <div className="space-y-4">
        <div className="divide-y divide-slate-50">
          {pointages.map((p) => {
            const hasOut = !!p.checkOutAt
            return (
              <div key={p.id} className="flex items-center gap-3 px-4 py-3">
                {/* Avatar */}
                <div className="w-9 h-9 rounded-full bg-pf-primary flex items-center justify-center text-white text-xs font-bold shrink-0">
                  {p.employee.avatarUrl
                    ? <img src={p.employee.avatarUrl} alt="" className="w-full h-full rounded-full object-cover" />
                    : initials(p.employee.firstName, p.employee.lastName)
                  }
                </div>

                {/* Infos */}
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold text-slate-800">
                    {p.employee.firstName} {p.employee.lastName}
                  </p>
                  <p className="text-xs text-slate-400">
                    {p.worksite?.name ?? "Sans chantier"}
                    {" · "}
                    {new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "short" }).format(new Date(p.date))}
                  </p>
                </div>

                {/* Horaires */}
                <div className="text-right shrink-0">
                  <p className="text-xs font-medium text-slate-700">
                    <span className="text-green-600">{fmt(p.checkInAt)}</span>
                    {" → "}
                    <span className={hasOut ? "text-blue-600" : "text-amber-400"}>{fmt(p.checkOutAt)}</span>
                  </p>
                  {p.checkInAt && p.checkOutAt && (
                    <p className="text-[11px] text-slate-400">{duration(p.checkInAt, p.checkOutAt)}</p>
                  )}
                  {p.checkInAt && !p.checkOutAt && (
                    <p className="text-[11px] text-amber-500">En cours</p>
                  )}
                </div>
              </div>
            )
          })}
        </div>
    </div>
  )
}
