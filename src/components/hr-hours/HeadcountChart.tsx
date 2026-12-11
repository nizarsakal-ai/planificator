// Heures RH, lot 9 : effectif en fin de mois sur douze mois. Graphique en barres dessiné côté serveur (aucun script),
// doublé d'un tableau lisible par les lecteurs d'écran. Sur un écran étroit, seuls les six derniers mois sont dessinés,
// pour que les chiffres restent lisibles ; le tableau garde toujours les douze mois.
import { Card, CardContent } from "@/components/ui/card"
import { headcountMonthName, type HeadcountPoint } from "@/lib/hr-hours/headcount.core"

const H = 200, TOP = 26, BOTTOM = 26, SIDE = 8

function Bars({ points, width, className }: { points: HeadcountPoint[]; width: number; className: string }) {
  const max = Math.max(1, ...points.map((p) => p.count))
  const slot = (width - 2 * SIDE) / points.length
  const bar = Math.min(slot * 0.62, 44)
  const plot = H - TOP - BOTTOM
  return (
    <svg viewBox={`0 0 ${width} ${H}`} className={className} aria-hidden="true" focusable="false">
      <line x1={SIDE} x2={width - SIDE} y1={H - BOTTOM + 0.5} y2={H - BOTTOM + 0.5} className="stroke-slate-200" strokeWidth="1" />
      {points.map((p, i) => {
        const h = Math.max(p.count === 0 ? 0 : 3, (p.count / max) * plot)
        const x = SIDE + i * slot + (slot - bar) / 2
        const y = H - BOTTOM - h
        const current = i === points.length - 1
        return (
          <g key={`${p.year}-${p.month}`}>
            <rect x={x} y={y} width={bar} height={h} rx="4" style={{ fill: `rgb(var(--pf-primary) / ${current ? 1 : 0.45})` }} />
            <text x={x + bar / 2} y={y - 7} textAnchor="middle" className="fill-slate-700 text-[13px] font-medium tabular-nums">{p.count}</text>
            <text x={x + bar / 2} y={H - 8} textAnchor="middle" className="fill-slate-500 text-[12px]">{p.label}</text>
          </g>
        )
      })}
    </svg>
  )
}

export function HeadcountChart({ points }: { points: HeadcountPoint[] }) {
  if (points.length === 0) return null
  const first = points[0], last = points[points.length - 1]
  const delta = last.count - first.count
  const trend = delta === 0 ? `stable sur ${points.length} mois` : `${delta > 0 ? "+" : "−"}${Math.abs(delta)} en ${points.length} mois`
  return (
    <Card><CardContent className="space-y-2 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold text-slate-900">Évolution des effectifs</h2>
        <p className="text-sm text-slate-600"><span className="font-semibold tabular-nums text-slate-900">{last.count}</span> salarié{last.count > 1 ? "s" : ""} aujourd&apos;hui · {trend}</p>
      </div>
      <Bars points={points.slice(-6)} width={360} className="h-auto w-full sm:hidden" />
      <Bars points={points} width={720} className="hidden h-auto w-full sm:block" />
      <table className="sr-only">
        <caption>Effectif en fin de mois sur {points.length} mois</caption>
        <thead><tr><th scope="col">Mois</th><th scope="col">Salariés</th></tr></thead>
        <tbody>{points.map((p) => <tr key={`${p.year}-${p.month}`}><th scope="row">{headcountMonthName(p)}</th><td>{p.count}</td></tr>)}</tbody>
      </table>
      <p className="text-xs text-slate-500">Effectif en fin de mois (mois en cours : à ce jour). Entrée : date d&apos;embauche, sinon premier contrat, sinon création de la fiche. Sortie d&apos;une fiche désactivée : fin du dernier contrat, sinon date de désactivation estimée.</p>
    </CardContent></Card>
  )
}
