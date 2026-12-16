import Link from "next/link"
import { AlertTriangle } from "@/components/icons/icones"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { FLEET_PERIODS, type FleetPeriodKey } from "@/lib/vehicules/fleet-trips-domain"
import type { FleetOverview as Data, FleetTruckRow } from "@/lib/vehicules/fleet-overview-service"

const euro = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 0 })
const km = (n: number) => `${n.toLocaleString("fr-FR")} km`
const dayFormat = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", timeZone: "UTC" })
const day = (d: string) => dayFormat.format(new Date(`${d}T00:00:00Z`))
const range = (a: string, b: string) => (a === b ? day(a) : `${day(a)} → ${day(b)}`)

export function FleetPeriodNav({ active }: { active: FleetPeriodKey }) {
  return (
    <nav aria-label="Période" className="flex flex-wrap gap-2">
      {FLEET_PERIODS.map((p) => (
        <Link key={p.key} href={`/vehicules?periode=${p.key}`} aria-current={active === p.key ? "page" : undefined}
          className={`rounded-full border px-3 py-1 text-sm ${active === p.key ? "border-pf-primary bg-pf-primary text-white" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"}`}>
          {p.label}
        </Link>
      ))}
    </nav>
  )
}

function TruckState({ truck: t }: { truck: FleetTruckRow }) {
  if (t.alerts.length > 0) {
    return (
      <ul className="space-y-1">
        {t.alerts.map((a) => (
          <li key={a.kind + a.text}>
            <Link href={a.href} className="inline-flex items-start gap-1 rounded-md bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800 hover:underline">
              <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />{a.text}
            </Link>
          </li>
        ))}
      </ul>
    )
  }
  if (!t.teamName) return <Link href="/vehicules?vue=camions" className="text-xs text-slate-500 underline">Sans équipe</Link>
  return <span className="text-xs font-medium text-emerald-700">{t.spans.length > 0 ? "Rien à faire" : "Au dépôt"}</span>
}

/** Suivi des camions : kilomètres et prix par chantier, calculés sans aucune saisie. */
export function FleetOverview({ data }: { data: Data }) {
  const approximate = data.trucks.some((t) => t.approximate)
  return (
    <div className="space-y-6">
      {data.depotLabel === null && (
        <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800">
          Les kilomètres ne peuvent pas être calculés : l&apos;adresse de l&apos;entreprise est absente ou n&apos;est pas reconnue. <Link href="/parametres" className="underline">Compléter dans Paramètres</Link>
        </p>
      )}
      {data.unknownCardFills > 0 && (
        <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800">
          {data.unknownCardFills === 1 ? "1 plein payé par carte n'est rattaché" : `${data.unknownCardFills} pleins payés par carte ne sont rattachés`} à aucun camion.
          Une photo de ticket par carte suffit : les pleins suivants se rangent seuls.
        </p>
      )}

      <Card>
        <CardHeader className="pb-3"><CardTitle className="text-sm font-semibold text-slate-700">Camions</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead><tr className="border-b border-slate-200 text-left text-xs text-slate-500">
              <th className="py-2 pr-3 font-medium">Camion</th><th className="py-2 pr-3 font-medium">Chantiers</th>
              <th className="py-2 pr-3 text-right font-medium">Kilomètres</th><th className="py-2 pr-3 text-right font-medium">Prix</th><th className="py-2 font-medium">À faire</th>
            </tr></thead>
            <tbody>
              {data.trucks.map((t) => {
                // Adresse manquante : le total serait faux, on ne l'affiche pas comme un vrai zéro.
                const unknown = t.km === 0 && t.alerts.some((a) => a.kind === "ADDRESS")
                return <tr key={t.id} className="border-b border-slate-100 align-top last:border-0">
                  <td className="py-3 pr-3"><p className="font-semibold text-slate-900">{t.matricule}</p><p className="text-xs text-slate-500">{[t.teamName, t.driverName].filter(Boolean).join(" · ") || t.model || "Sans équipe"}</p></td>
                  <td className="py-3 pr-3">
                    {t.spans.length === 0 ? <span className="text-slate-400">Aucun chantier</span> : t.spans.map((s) => (
                      <p key={s.worksiteId + s.from}><Link href={`/chantiers/${s.worksiteId}`} className="text-slate-800 hover:underline">{s.name}</Link> <span className="whitespace-nowrap text-xs text-slate-500">{range(s.from, s.to)}</span></p>
                    ))}
                  </td>
                  <td className="whitespace-nowrap py-3 pr-3 text-right tabular-nums">{unknown ? "—" : km(t.km)}{t.approximate ? " *" : ""}{t.measured && <p className="text-xs text-slate-500">selon le compteur</p>}</td>
                  <td className="whitespace-nowrap py-3 pr-3 text-right font-semibold tabular-nums">{unknown || (t.fuelCost === null && t.km > 0) ? "—" : euro.format(t.total)}</td>
                  <td className="py-3"><TruckState truck={t} /></td>
                </tr>
              })}
            </tbody>
          </table>
        </CardContent>
      </Card>

      {data.worksites.length > 0 && (
        <Card>
          <CardHeader className="pb-3"><CardTitle className="text-sm font-semibold text-slate-700">Prix du déplacement par chantier</CardTitle></CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-sm">
              <thead><tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                <th className="py-2 pr-3 font-medium">Chantier</th><th className="py-2 pr-3 text-right font-medium">Kilomètres</th>
                <th className="py-2 pr-3 text-right font-medium">Carburant</th><th className="py-2 pr-3 text-right font-medium">Péages</th><th className="py-2 text-right font-medium">Total</th>
              </tr></thead>
              <tbody className="tabular-nums">
                {data.worksites.map((w) => (
                  <tr key={w.worksiteId || "hors"} className="border-b border-slate-100 last:border-0">
                    <td className="py-2.5 pr-3">{w.worksiteId ? <Link href={`/chantiers/${w.worksiteId}`} className="hover:underline">{w.name}</Link> : w.name}</td>
                    <td className="whitespace-nowrap py-2.5 pr-3 text-right">{km(w.km)}</td>
                    <td className="py-2.5 pr-3 text-right">{w.fuelCost === null ? "—" : euro.format(w.fuelCost)}</td>
                    <td className="py-2.5 pr-3 text-right">{euro.format(w.tolls)}</td>
                    <td className="py-2.5 text-right font-semibold">{w.fuelCost === null && w.km > 0 ? "—" : euro.format(w.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      <p className="text-xs text-slate-500">
        Kilomètres calculés par la route{data.depotLabel ? ` depuis ${data.depotLabel}` : ""}, d&apos;après le planning et les logements, jours à venir compris. Carburant estimé, péages réels.
        {approximate ? " * Distance approximative, recalculée automatiquement." : ""}
      </p>
    </div>
  )
}
