// Heures RH, lot 2 : soldes de congés par salarié (calculés, jamais stockés) et ajustements manuels tracés.
// Drapeaux HR_HOURS_ENABLED et HR_LEAVE_ENABLED + ADMIN/SUPER_ADMIN.
import type { Metadata } from "next"
import { PageBanner } from "@/components/layout/PageBanner"
import { prisma } from "@/lib/prisma"
import { hrLeavePageAccess } from "@/lib/hr-hours/access"
import { localParts, longDay, parseDay } from "@/lib/hr-hours/hr-hours.core"
import { companyTimeZone } from "@/lib/hr-hours/hr-hours.service"
import { LEAVE_KIND_LABEL, fmtDays } from "@/lib/hr-hours/leave.core"
import { getBalancesView } from "@/lib/hr-hours/leave.service"
import { addLeaveAdjustmentAction } from "@/lib/actions/hr-leave.actions"
import { serverNow } from "@/lib/billing/clock"
import { AdminOnlyNotice } from "@/components/stock/AdminOnlyNotice"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { SELECT_CLASS, StockFlash } from "@/components/stock/StockFlash"
import { FormulaireRetour, MessageRetour, ZoneRetour } from "@/components/crm/RetourFormulaire"
import { HrHoursTabs } from "@/components/hr-hours/HrHoursTabs"

export const metadata: Metadata = { title: "Congés" }

const LABEL = "grid min-w-0 grid-cols-1 gap-1 text-sm font-medium text-slate-700"

export default async function HrLeaveBalancesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await hrLeavePageAccess()
  if (!ctx) return <AdminOnlyNotice />
  const params = await searchParams
  const todayKey = localParts(serverNow(), await companyTimeZone(prisma, ctx.companyId)).day
  const v = await getBalancesView(prisma, ctx.companyId, parseDay(todayKey) as Date)
  const names = new Map(v.employees.map((e) => [e.id, e]))
  const withoutContract = v.rows.filter((r) => !r.hasContract).length
  const firstPeriod = v.rows[0]?.balances
  return (
    <ZoneRetour rendu={Date.now()}>
    <div className="space-y-4">
      <div className="space-y-3">
        <PageBanner theme="planning" title="Planning horaire" subtitle="Les créneaux de chaque salarié, heure par heure" />
        <HrHoursTabs active="conges" />
      </div>
      <MessageRetour><StockFlash params={params} /></MessageRetour>
      <p className="text-sm text-slate-500">
        Les soldes sont recalculés à chaque affichage à partir de la règle du type de congé, des contrats, des absences et des ajustements.
        Les demandes se font et se valident toujours dans <a href="/absences" className="text-pf-primary-ink underline">Absences</a>.
      </p>

      {v.enabledKinds.length === 0 ? (
        <Card><CardContent className="p-6 text-center text-sm text-slate-500">Aucun type de congé n&apos;est actif. Activez-en un dans <a href="/planning-horaire/conges/regles" className="text-pf-primary-ink underline">Règles de congés</a>.</CardContent></Card>
      ) : v.employees.length === 0 ? (
        <Card><CardContent className="p-6 text-center text-sm text-slate-500">Aucun salarié actif. Créez d&apos;abord vos salariés dans <a href="/employes" className="text-pf-primary-ink underline">Employés</a>.</CardContent></Card>
      ) : (
        <>
          {withoutContract > 0 && (
            <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
              {withoutContract} salarié{withoutContract > 1 ? "s" : ""} sans contrat : aucun jour ne s&apos;acquiert sans contrat. Saisissez-le dans <a href="/planning-horaire/contrats" className="underline">Contrats</a>.
            </p>
          )}

          <Card><CardContent className="overflow-x-auto p-0">
            <table className="w-full min-w-[980px] text-sm">
              <caption className="px-3 py-2 text-left text-sm font-semibold text-slate-900">
                Soldes au {longDay(parseDay(todayKey) as Date)}
                {firstPeriod && <span className="ml-2 font-normal text-slate-500">{firstPeriod.map((b) => `${LEAVE_KIND_LABEL[b.kind]} : période du ${longDay(b.period.start)} au ${longDay(b.period.end)}`).join(" · ")}</span>}
              </caption>
              <thead className="bg-slate-50 text-left text-xs text-slate-500">
                <tr>
                  <th scope="col" className="px-3 py-2">Salarié</th><th scope="col" className="px-3 py-2">Type</th>
                  <th scope="col" className="px-3 py-2 text-right">Acquis avant</th><th scope="col" className="px-3 py-2 text-right">Report</th><th scope="col" className="px-3 py-2 text-right">Dotation</th>
                  <th scope="col" className="px-3 py-2 text-right">Ajustements</th><th scope="col" className="px-3 py-2 text-right">Pris</th>
                  <th scope="col" className="px-3 py-2 text-right">Disponible</th><th scope="col" className="px-3 py-2 text-right">En attente</th>
                  <th scope="col" className="px-3 py-2 text-right">En cours d&apos;acquisition</th>
                </tr>
              </thead>
              <tbody>
                {v.rows.map((r) => r.balances.map((b, i) => {
                  const e = names.get(r.employeeId)
                  return (
                    <tr key={`${r.employeeId}-${b.kind}`} className={i === 0 ? "border-t" : ""}>
                      {i === 0 && (
                        <th scope="rowgroup" rowSpan={r.balances.length} className="max-w-56 px-3 py-2 text-left align-top font-medium text-slate-900">
                          <span className="block truncate">{e ? `${e.lastName} ${e.firstName}` : "Salarié"}</span>
                          <span className="block truncate text-xs font-normal text-slate-500">{r.hasContract ? e?.jobTitle ?? "—" : "Contrat à saisir"}</span>
                        </th>
                      )}
                      <td className="px-3 py-2 text-slate-700">{LEAVE_KIND_LABEL[b.kind]}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{fmtDays(b.carriedX100)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{fmtDays(b.carryOverX100)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{fmtDays(b.grantedX100)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{fmtDays(b.adjustmentsX100)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{fmtDays(b.takenX100)}</td>
                      <td className={`px-3 py-2 text-right font-semibold tabular-nums ${b.availableX100 < 0 ? "text-red-700" : "text-slate-900"}`}>{fmtDays(b.availableX100)}</td>
                      <td className={`px-3 py-2 text-right tabular-nums ${b.afterPendingX100 < 0 && b.pendingX100 > 0 ? "font-medium text-amber-700" : "text-slate-600"}`}>{fmtDays(b.pendingX100)}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-slate-600">{fmtDays(b.accruingX100)}</td>
                    </tr>
                  )
                }))}
              </tbody>
            </table>
          </CardContent></Card>
          <p className="text-xs text-slate-500">
            Disponible = acquis de la période précédente + report + dotation + ajustements − jours pris (plus les jours en cours d&apos;acquisition si la règle autorise la prise anticipée).
            Les jours fériés et les dimanches ne sont pas décomptés ; une demi-journée compte 0,5 jour. Report : jours non pris de la période précédente, dans la limite fixée dans <a href="/planning-horaire/conges/regles" className="underline">Règles de congés</a> (sans limite saisie, rien n&apos;est reporté).
            Règles légales par défaut ; votre convention collective peut en prévoir d&apos;autres. À contrôler.
          </p>

          <Card><CardContent className="p-4">
            <h2 className="mb-1 text-sm font-semibold text-slate-900">Ajuster un solde</h2>
            <p className="mb-3 text-xs text-slate-500">Reprise d&apos;un solde existant, report, correction. Un ajustement ne se supprime pas : pour l&apos;annuler, saisissez l&apos;ajustement inverse.</p>
            <FormulaireRetour action={addLeaveAdjustmentAction} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
              <label className={`${LABEL} lg:col-span-2`}>Salarié
                <select name="employeeId" required defaultValue="" className={SELECT_CLASS}>
                  <option value="" disabled>Choisir…</option>
                  {v.employees.map((e) => <option key={e.id} value={e.id}>{e.lastName} {e.firstName}</option>)}
                </select>
              </label>
              <label className={LABEL}>Type
                <select name="kind" required defaultValue={v.enabledKinds[0]} className={SELECT_CLASS}>
                  {v.enabledKinds.map((k) => <option key={k} value={k}>{LEAVE_KIND_LABEL[k]}</option>)}
                </select>
              </label>
              <label className={LABEL}>Jours (négatif pour retirer)
                <Input name="days" required inputMode="decimal" maxLength={8} placeholder="2,5" />
              </label>
              <label className={LABEL}>Date d&apos;effet
                <Input name="effectiveDate" type="date" required defaultValue={todayKey} />
              </label>
              <label className={`${LABEL} sm:col-span-2 lg:col-span-5`}>Motif
                <Input name="reason" required maxLength={300} placeholder="Reprise du solde au 1er juin" />
              </label>
              <div className="flex items-end"><Button type="submit" className="w-full">Enregistrer</Button></div>
            </FormulaireRetour>
          </CardContent></Card>

          <Card><CardContent className="overflow-x-auto p-0">
            <table className="w-full min-w-[720px] text-sm">
              <caption className="px-3 py-2 text-left text-sm font-semibold text-slate-900">Derniers ajustements</caption>
              <thead className="bg-slate-50 text-left text-xs text-slate-500">
                <tr><th scope="col" className="px-3 py-2">Date d&apos;effet</th><th scope="col" className="px-3 py-2">Salarié</th><th scope="col" className="px-3 py-2">Type</th><th scope="col" className="px-3 py-2 text-right">Jours</th><th scope="col" className="px-3 py-2">Motif</th></tr>
              </thead>
              <tbody>
                {v.adjustments.length === 0 && <tr><td colSpan={5} className="px-3 py-8 text-center text-slate-400">Aucun ajustement pour le moment.</td></tr>}
                {v.adjustments.map((a) => (
                  <tr key={a.id} className="border-t">
                    <td className="whitespace-nowrap px-3 py-2">{longDay(a.effectiveDate)}</td>
                    <td className="max-w-56 truncate px-3 py-2 font-medium text-slate-900">{a.employee.lastName} {a.employee.firstName}</td>
                    <td className="px-3 py-2">{LEAVE_KIND_LABEL[a.kind]}</td>
                    <td className={`px-3 py-2 text-right tabular-nums ${a.daysX100 < 0 ? "text-red-700" : "text-slate-900"}`}>{a.daysX100 > 0 ? "+" : ""}{fmtDays(a.daysX100)}</td>
                    <td className="max-w-md break-words px-3 py-2 text-slate-600">{a.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent></Card>
        </>
      )}
    </div>
    </ZoneRetour>
  )
}
