import { AlertTriangle, Wallet } from "@/components/icons/icones"
import { formatCents, type HousingCostSummary } from "@/lib/housing/housing-costs"

const monthFormat = new Intl.DateTimeFormat("fr-FR", { month: "long", timeZone: "UTC" })
const dayFormat = new Intl.DateTimeFormat("fr-FR", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })

function fmtDay(key: string) {
  return dayFormat.format(new Date(`${key}T00:00:00Z`))
}

function missing(n: number) {
  return n > 0 ? `${n} sans prix` : null
}

function deadlineLabel(daysLeft: number) {
  if (daysLeft === 0) return "dernier jour aujourd'hui"
  if (daysLeft === 1) return "dernier jour demain"
  return `encore ${daysLeft} jours`
}

/** Coût des séjours (mois en cours, à venir) et annulations gratuites qui se terminent bientôt. */
export function HousingCostsPanel({ summary }: { summary: HousingCostSummary }) {
  const monthName = monthFormat.format(new Date(`${summary.month}-01T00:00:00Z`))
  const cards = [
    {
      label: `Séjours de ${monthName}`,
      total: summary.monthTotalCents,
      count: summary.monthStays,
      note: missing(summary.monthStaysWithoutPrice),
    },
    {
      label: "Séjours à venir",
      total: summary.upcomingTotalCents,
      count: summary.upcomingStays,
      note: missing(summary.upcomingStaysWithoutPrice),
    },
  ]

  return (
    <div className="space-y-3">
      {summary.deadlines.length > 0 && (
        <section className="rounded-xl border border-orange-200 bg-orange-50 p-4">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-orange-900">
            <AlertTriangle className="h-4 w-4" />
            Annulation gratuite bientôt terminée
          </h2>
          <p className="mt-0.5 text-xs text-orange-800/80">
            Vérifiez que ces équipes iront bien sur place : passé ce jour, la réservation est due.
          </p>
          <ul className="mt-3 space-y-1.5">
            {summary.deadlines.map((d) => (
              <li key={d.id} className="flex flex-wrap items-baseline gap-x-2 text-sm text-orange-950">
                <span className="font-semibold">{d.teamName}</span>
                <span className="text-orange-900/80">· {d.label} · arrivée {fmtDay(d.startDate)}</span>
                <span className="font-medium">
                  — gratuit jusqu&apos;au {fmtDay(d.until)} ({deadlineLabel(d.daysLeft)})
                </span>
                {d.totalPriceCents != null && (
                  <span className="tabular-nums text-orange-900/80">· {formatCents(d.totalPriceCents)}</span>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="grid grid-cols-2 gap-4">
        {cards.map((c) => (
          <div key={c.label} className="rounded-xl border bg-card p-4">
            <div className="flex items-center gap-1.5 text-xs text-slate-500">
              <Wallet className="h-3.5 w-3.5" />
              {c.label}
            </div>
            <p className="mt-1 text-2xl font-bold tabular-nums text-slate-800">{formatCents(c.total)}</p>
            <p className="text-xs text-slate-500">
              {c.count} séjour{c.count > 1 ? "s" : ""}
              {c.note ? ` · ${c.note}` : ""}
            </p>
          </div>
        ))}
      </div>
    </div>
  )
}
