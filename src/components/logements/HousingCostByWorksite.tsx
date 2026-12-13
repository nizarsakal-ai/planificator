import Link from "next/link"
import { Download, Wallet } from "@/components/icons/icones"
import { formatCents } from "@/lib/housing/housing-costs"
import type { HousingCostByWorksite as Data } from "@/lib/housing/housing-cost-by-worksite"

const monthFormat = new Intl.DateTimeFormat("fr-FR", { month: "long", timeZone: "UTC" })

const dayFormat = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", timeZone: "UTC" })
const day = (iso: string) => dayFormat.format(new Date(`${iso}T00:00:00Z`))

function monthName(key: string) {
  const name = monthFormat.format(new Date(`${key}-01T00:00:00Z`))
  return name.charAt(0).toUpperCase() + name.slice(1)
}

/** Coût des logements réparti par chantier (nuit par nuit), mois précédent et mois en cours. */
export function HousingCostByWorksite({ data }: { data: Data }) {
  if (data.rows.length === 0) return null
  const totals = data.months.map((_, i) => data.rows.reduce((sum, r) => sum + r.cents[i], 0))
  const grand = totals.reduce((a, b) => a + b, 0)

  return (
    <section className="rounded-xl border bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-800">
          <Wallet className="h-4 w-4 text-slate-500" />
          Coût des logements par chantier
        </h2>
        <a
          href="/logements/cout-par-chantier"
          download
          className="inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50"
        >
          <Download className="h-3.5 w-3.5" />
          Télécharger (Excel)
        </a>
      </div>
      <p className="mt-0.5 text-xs text-slate-500">
        Chaque nuit est comptée sur le chantier où l&apos;équipe travaille ce jour-là.
        {data.staysWithoutPrice > 0 &&
          ` ${data.staysWithoutPrice} séjour${data.staysWithoutPrice > 1 ? "s" : ""} sans prix ne ${data.staysWithoutPrice > 1 ? "sont" : "est"} pas compté${data.staysWithoutPrice > 1 ? "s" : ""}.`}
      </p>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-xs text-slate-500">
              <th className="py-1.5 pr-3 text-left font-medium">Chantier</th>
              {data.months.map((m) => (
                <th key={m} className="py-1.5 px-3 text-right font-medium">{monthName(m)}</th>
              ))}
              <th className="py-1.5 pl-3 text-right font-medium">Total</th>
            </tr>
          </thead>
          <tbody>
            {data.rows.map((r) => (
              <tr key={r.worksiteId ?? "none"} className="border-b last:border-0">
                <td className="py-1.5 pr-3">
                  {r.worksiteId ? (
                    <Link href={`/chantiers/${r.worksiteId}`} className="text-slate-800 hover:underline">{r.name}</Link>
                  ) : (
                    <span className="italic text-slate-500">{r.name}</span>
                  )}
                </td>
                {r.cents.map((c, i) => (
                  <td key={i} className="py-1.5 px-3 text-right tabular-nums text-slate-600">{c > 0 ? formatCents(c) : "—"}</td>
                ))}
                <td className="py-1.5 pl-3 text-right font-medium tabular-nums text-slate-800">{formatCents(r.totalCents)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t text-xs font-semibold text-slate-700">
              <td className="py-1.5 pr-3">Total</td>
              {totals.map((t, i) => (
                <td key={i} className="py-1.5 px-3 text-right tabular-nums">{formatCents(t)}</td>
              ))}
              <td className="py-1.5 pl-3 text-right tabular-nums">{formatCents(grand)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      {data.unassigned.length > 0 && (
        <details className="mt-3 text-xs">
          <summary className="cursor-pointer select-none font-medium text-slate-600 hover:text-slate-800">
            Détail des nuits sans chantier prévu
          </summary>
          <p className="mt-1.5 text-slate-500">
            Nuits payées alors que l&apos;équipe n&apos;a aucun chantier ce jour-là dans le planning.
          </p>
          <ul className="mt-1.5 divide-y">
            {data.unassigned.map((u, i) => (
              <li key={i} className="flex items-baseline justify-between gap-3 py-1.5">
                <span className="text-slate-700">
                  <span className="font-medium">{u.teamName}</span>
                  <span className="text-slate-500">
                    {" · "}{u.nights} nuit{u.nights > 1 ? "s" : ""}
                    {u.first === u.last ? ` le ${day(u.first)}` : ` entre le ${day(u.first)} et le ${day(u.last)}`}
                  </span>
                </span>
                <span className="shrink-0 tabular-nums text-slate-700">{formatCents(u.cents)}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}
