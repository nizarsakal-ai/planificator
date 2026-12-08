// Heures RH, lot 1 : rapport d'heures d'un mois (prévu par semaine, nuit, heures supplémentaires, pointé). Lecture seule.
import { PageBanner } from "@/components/layout/PageBanner"
import { prisma } from "@/lib/prisma"
import type { HrHoursContext } from "@/lib/hr-hours/access"
import { CONTRACT_TYPE_LABEL, addDays, fmtCents, fmtMinutes, fmtWeekly, formatMonth, monthLabel, parseDay } from "@/lib/hr-hours/hr-hours.core"
import { getHoursReport } from "@/lib/hr-hours/hr-hours.service"
import { Card, CardContent } from "@/components/ui/card"
import { HrHoursTabs } from "@/components/hr-hours/HrHoursTabs"

const LINK = "rounded-md border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
const WEEK = new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", day: "numeric", month: "short" })

export async function HoursReportView({ ctx, from, to }: { ctx: HrHoursContext; from: Date; to: Date }) {
  const { rows, mondays } = await getHoursReport(prisma, ctx.companyId, from, to)
  const month = formatMonth(from)
  const total = (pick: (r: (typeof rows)[number]) => number) => rows.reduce((n, r) => n + pick(r), 0)
  const hasData = rows.some((r) => r.plannedMinutes > 0 || r.workedMinutes > 0)
  return (
    <div className="space-y-4">
      <div className="space-y-3">
        <PageBanner theme="planning" title="Planning horaire" subtitle="Les créneaux de chaque salarié, heure par heure" />
        <HrHoursTabs active="rapport" />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <a href={`/planning-horaire/rapport/${formatMonth(addDays(from, -1))}`} className={LINK} aria-label="Mois précédent">← Précédent</a>
          <a href="/planning-horaire/rapport" className={LINK}>Ce mois</a>
          <a href={`/planning-horaire/rapport/${formatMonth(addDays(to, 1))}`} className={LINK} aria-label="Mois suivant">Suivant →</a>
          <h2 className="ml-2 text-sm font-semibold capitalize text-slate-900">{monthLabel(from)}</h2>
        </div>
        <a href={`/planning-horaire/rapport/${month}/export`} className="rounded-md bg-slate-900 px-3 py-2 text-sm font-medium text-white hover:bg-slate-800">Exporter en Excel</a>
      </div>

      {rows.length === 0 ? (
        <Card><CardContent className="p-6 text-center text-sm text-slate-500">Aucun salarié actif.</CardContent></Card>
      ) : (
        <Card><CardContent className="overflow-x-auto p-0">
          <table className="w-full min-w-[1100px] text-sm">
            <caption className="sr-only">Heures par salarié pour {monthLabel(from)}</caption>
            <thead className="text-left text-xs uppercase text-slate-500">
              <tr className="bg-slate-50">
                <th scope="col" rowSpan={2} className="sticky left-0 z-10 bg-slate-50 px-3 py-2 align-bottom">Salarié</th>
                <th scope="colgroup" colSpan={3} className="border-l px-3 py-1 text-center">Contrat</th>
                <th scope="colgroup" colSpan={mondays.length} className="border-l px-3 py-1 text-center">Heures prévues par semaine</th>
                <th scope="colgroup" colSpan={4} className="border-l px-3 py-1 text-center">Total prévu</th>
                <th scope="colgroup" colSpan={2} className="border-l px-3 py-1 text-center">Pointé</th>
              </tr>
              <tr className="bg-slate-50">
                <th scope="col" className="border-l px-3 py-2">Type</th><th scope="col" className="px-3 py-2 text-right">Hebdo</th><th scope="col" className="px-3 py-2 text-right">Taux</th>
                {mondays.map((m, i) => <th key={m} scope="col" className={`px-2 py-2 text-right normal-case ${i === 0 ? "border-l" : ""}`}>{WEEK.format(parseDay(m) as Date)}</th>)}
                <th scope="col" className="border-l px-3 py-2 text-right">Heures</th><th scope="col" className="px-3 py-2 text-right">Normales</th><th scope="col" className="px-3 py-2 text-right">Supp.</th><th scope="col" className="px-3 py-2 text-right">Nuit</th>
                <th scope="col" className="border-l px-3 py-2 text-right">Heures</th><th scope="col" className="px-3 py-2 text-right">Écart</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.employee.id} className="border-t">
                  <th scope="row" className="sticky left-0 z-10 max-w-48 bg-white px-3 py-2 text-left font-medium text-slate-900">
                    <span className="block truncate">{r.employee.lastName} {r.employee.firstName}</span>
                    <span className="block truncate text-xs font-normal text-slate-500">{r.employee.jobTitle ?? "—"}</span>
                  </th>
                  <td className="border-l px-3 py-2">{r.contract ? CONTRACT_TYPE_LABEL[r.contract.type] : <a href="/planning-horaire/contrats" className="text-pf-primary-ink underline">À saisir</a>}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{r.contract ? fmtWeekly(r.contract.weeklyMinutes) : "—"}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{r.contract?.hourlyRateCents != null ? `${fmtCents(r.contract.hourlyRateCents)} €` : "—"}</td>
                  {r.weeks.map((w, i) => <td key={w.monday} className={`px-2 py-2 text-right tabular-nums text-slate-600 ${i === 0 ? "border-l" : ""}`}>{fmtMinutes(w.plannedMinutes)}</td>)}
                  <td className="border-l px-3 py-2 text-right font-medium tabular-nums text-slate-900">{fmtMinutes(r.plannedMinutes)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmtMinutes(r.normalMinutes)}</td>
                  <td className={`px-3 py-2 text-right tabular-nums ${r.overtimeMinutes > 0 ? "font-medium text-amber-700" : ""}`}>{fmtMinutes(r.overtimeMinutes)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmtMinutes(r.nightMinutes)}</td>
                  <td className="border-l px-3 py-2 text-right tabular-nums">{fmtMinutes(r.workedMinutes)}</td>
                  <td className={`px-3 py-2 text-right tabular-nums ${r.gapMinutes !== null && r.gapMinutes < 0 ? "text-red-700" : ""}`}>{r.gapMinutes === null ? "–" : r.gapMinutes === 0 ? "0h00" : fmtMinutes(r.gapMinutes)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 bg-slate-50 font-medium">
                <th scope="row" colSpan={4} className="sticky left-0 bg-slate-50 px-3 py-2 text-left">Total</th>
                {mondays.map((m, i) => <td key={m} className={`px-2 py-2 text-right tabular-nums ${i === 0 ? "border-l" : ""}`}>{fmtMinutes(total((r) => r.weeks[i]?.plannedMinutes ?? 0))}</td>)}
                <td className="border-l px-3 py-2 text-right tabular-nums">{fmtMinutes(total((r) => r.plannedMinutes))}</td>
                <td className="px-3 py-2 text-right tabular-nums">{fmtMinutes(total((r) => r.normalMinutes))}</td>
                <td className="px-3 py-2 text-right tabular-nums">{fmtMinutes(total((r) => r.overtimeMinutes))}</td>
                <td className="px-3 py-2 text-right tabular-nums">{fmtMinutes(total((r) => r.nightMinutes))}</td>
                <td className="border-l px-3 py-2 text-right tabular-nums">{fmtMinutes(total((r) => r.workedMinutes))}</td>
                <td className="px-3 py-2" />
              </tr>
            </tfoot>
          </table>
        </CardContent></Card>
      )}
      {rows.length > 0 && !hasData && <p className="text-sm text-slate-500">Aucun créneau ni pointage sur ce mois. Les heures apparaîtront dès qu&apos;un créneau sera posé dans le planning.</p>}
      <p className="text-xs text-slate-500">
        Heures supplémentaires : heures prévues au-delà de la durée hebdomadaire du contrat, comptées pour les semaines entières qui se terminent dans le mois. Heures de nuit : entre 21 h et 6 h, pauses non déduites.
        Ces règles sont les valeurs légales par défaut ; votre convention collective peut en prévoir d&apos;autres. À contrôler avant la paie.
      </p>
    </div>
  )
}
