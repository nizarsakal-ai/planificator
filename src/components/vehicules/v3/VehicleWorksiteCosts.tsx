"use client"

/**
 * Dépenses réelles du camion par chantier : aucune saisie, aucun rattachement manuel.
 * Kilomètres et carburant estimé sont dans le suivi des véhicules (/vehicules), calculés d'après le planning.
 */
import { useEffect, useState } from "react"
import Link from "next/link"
import type { WorksiteCostsResult } from "@/lib/vehicules/v3/worksite-costs-service"
import { VehicleBankFuel } from "./VehicleBankFuel"

const eur = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" })
const num = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 })
const input = "block w-full rounded-lg border border-slate-300 bg-white p-2 text-black"

function monthStart(today: string) { return `${today.slice(0, 8)}01` }

export function VehicleWorksiteCosts({ truckId, timeZone }: { truckId: string; timeZone: string }) {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date())
  const [from, setFrom] = useState(monthStart(today))
  const [to, setTo] = useState(today)
  const [data, setData] = useState<WorksiteCostsResult | null>(null)
  const [state, setState] = useState<"loading" | "ready" | "error">("loading")
  const [reload, setReload] = useState(0)

  useEffect(() => {
    if (!from || !to || to < from) return
    const controller = new AbortController()
    setState("loading")
    const query = new URLSearchParams({ from, to })
    fetch(`/api/trucks/${encodeURIComponent(truckId)}/worksite-costs?${query}`, { cache: "no-store", signal: controller.signal })
      .then(async (r) => { if (!r.ok) throw new Error(); return (await r.json()) as WorksiteCostsResult })
      .then((d) => { setData(d); setState("ready") })
      .catch(() => { if (!controller.signal.aborted) setState("error") })
    return () => controller.abort()
  }, [truckId, from, to, reload])

  const c = data?.consumption?.current
  const consumptionNote = !data?.consumption || !c ? null
    : data.consumptionSource === "MEASURED"
      ? `Consommation mesurée de ce camion : ${num.format(c.lPer100Km ?? 0)} L/100 km sur les ${data.consumption.windowDays} derniers jours (${c.fills} pleins, ${num.format(c.km)} km${c.litresFromAmount > 0 ? `, ${c.litresFromAmount} plein${c.litresFromAmount > 1 ? "s" : ""} sans ticket estimé${c.litresFromAmount > 1 ? "s" : ""} au prix moyen` : ""}).`
      : c.status === "IMPLAUSIBLE"
        ? `Consommation mesurée incohérente (${num.format(c.lPer100Km ?? 0)} L/100 km) : un ticket ou un relevé du compteur est probablement faux. Forfait de ${num.format(data.consumptionLPer100Km)} L/100 km utilisé.`
        : `Pas encore assez de données pour mesurer la consommation (il faut au moins 3 pleins et 3 000 km avec le compteur) : forfait de ${num.format(data.consumptionLPer100Km)} L/100 km utilisé.`
  const riseNote = data?.consumption?.riseRatio
    ? `Hausse de consommation de ${Math.round(data.consumption.riseRatio * 100)} % par rapport aux 90 jours précédents (${num.format(data.consumption.previous.lPer100Km ?? 0)} → ${num.format(c?.lPer100Km ?? 0)} L/100 km) : vérifiez le véhicule et les tickets.`
    : null

  const spent = data?.rows.filter((r) => r.expensesTotal > 0 || r.cardSpendTotal > 0) ?? []

  return (
    <section aria-labelledby="worksite-costs" className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="worksite-costs" className="text-xl font-semibold">Dépenses par chantier</h2>
          <p className="text-sm text-slate-600">Tickets, dépenses et paiements par carte du camion. <Link className="underline" href="/vehicules">Voir les kilomètres et le prix du déplacement</Link></p>
        </div>
        <div className="flex gap-2">
          <label className="text-sm">Du<input type="date" className={input} value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></label>
          <label className="text-sm">Au<input type="date" className={input} value={to} min={from} onChange={(e) => setTo(e.target.value)} /></label>
        </div>
      </div>

      {state === "ready" && consumptionNote && <p className="text-sm text-slate-700">{consumptionNote}</p>}
      {state === "ready" && riseNote && <p role="alert" className="rounded border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900">{riseNote}</p>}
      {state === "loading" && <p role="status" className="text-sm text-slate-500">Calcul en cours…</p>}
      {state === "error" && <p role="alert" className="text-sm text-red-700">Coûts par chantier indisponibles pour le moment. Réessayez dans un instant.</p>}

      {state === "ready" && data && (spent.length === 0 ? (
        <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
          Aucune dépense sur cette période.
        </p>
      ) : (
        <>
          <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-xl bg-slate-50 p-3"><dt className="text-sm text-slate-600">Dépenses enregistrées</dt><dd className="text-2xl font-semibold">{eur.format(data.totals.expensesTotal)}</dd></div>
            <div className="rounded-xl bg-slate-50 p-3"><dt className="text-sm text-slate-600">Péages, repas, hôtels</dt><dd className="text-2xl font-semibold">{eur.format(data.totals.cardSpendTotal)}</dd></div>
          </dl>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b text-slate-600">
                <tr><th className="py-2 pr-3">Chantier</th><th className="py-2 pr-3 text-right">Dépenses enregistrées</th><th className="py-2 text-right">Péages, repas, hôtels</th></tr>
              </thead>
              <tbody>
                {spent.map((r) => (
                  <tr key={r.key} className="border-b align-top last:border-0">
                    <td className="py-2 pr-3 font-medium">
                      {r.worksiteId ? <Link className="underline" href={`/chantiers/${encodeURIComponent(r.worksiteId)}`}>{r.name}</Link> : <span className="text-slate-500">{r.name}</span>}
                    </td>
                    <td className="py-2 pr-3 text-right">
                      {r.expensesTotal > 0 ? eur.format(r.expensesTotal) : "—"}
                      {r.pendingExpenses > 0 && <span className="block text-xs text-amber-700">dont {r.pendingExpenses} à valider</span>}
                    </td>
                    <td className="py-2 text-right">
                      {r.cardSpendTotal > 0 ? eur.format(r.cardSpendTotal) : "—"}
                      {r.cardSpendTotal > 0 && <span className="block text-xs text-slate-500">{[["Péages", r.cardSpend.TOLL], ["Repas", r.cardSpend.MEAL], ["Hôtels", r.cardSpend.HOTEL]].filter(([, v]) => (v as number) > 0).map(([k, v]) => `${k} ${eur.format(v as number)}`).join(" · ")}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <p className="text-xs text-slate-500">
            Dépenses et frais de carte sont rattachés au chantier où l’équipe est planifiée ce jour-là.
            {data.otherCurrencyExpenses > 0 && ` ${data.otherCurrencyExpenses} dépense(s) dans une autre devise non comptée(s).`}
          </p>
        </>
      ))}

      {state !== "error" && <VehicleBankFuel truckId={truckId} from={from} to={to} onRecorded={() => setReload((n) => n + 1)} />}
    </section>
  )
}
