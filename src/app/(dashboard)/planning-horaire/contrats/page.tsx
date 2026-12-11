// Heures RH, lot 1 : contrats des salariés (type, dates, durée hebdomadaire, taux horaire, base mensuelle). Ces données
// alimentent le planning horaire et le rapport d'heures ; aucun calcul de paie. Drapeau HR_HOURS_ENABLED + ADMIN/SUPER_ADMIN.
import type { Metadata } from "next"
import { PageBanner } from "@/components/layout/PageBanner"
import { prisma } from "@/lib/prisma"
import { hrHoursPageAccess } from "@/lib/hr-hours/access"
import { CONTRACT_TYPES, CONTRACT_TYPE_LABEL, contractAt, fmtCents, fmtWeekly, formatDay, localParts, longDay, parseDay } from "@/lib/hr-hours/hr-hours.core"
import { companyTimeZone, listContractsView } from "@/lib/hr-hours/hr-hours.service"
import { createContractAction, deleteContractAction, setContractEndAction } from "@/lib/actions/hr-hours.actions"
import { serverNow } from "@/lib/billing/clock"
import { SIGNATURE_STATE_BADGE, SIGNATURE_STATE_LABEL, contractTerms, signatureState } from "@/lib/hr-hours/staff.core"
import { latestSignatureByContract } from "@/lib/hr-hours/staff.service"
import { AdminOnlyNotice } from "@/components/stock/AdminOnlyNotice"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { SELECT_CLASS, StockFlash } from "@/components/stock/StockFlash"
import { FormulaireRetour, MessageRetour, ZoneRetour } from "@/components/crm/RetourFormulaire"
import { HrHoursTabs } from "@/components/hr-hours/HrHoursTabs"

export const metadata: Metadata = { title: "Contrats" }

export default async function HrHoursContractsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await hrHoursPageAccess()
  if (!ctx) return <AdminOnlyNotice />
  const params = await searchParams
  const [{ employees, contracts }, timeZone, signed] = await Promise.all([listContractsView(prisma, ctx.companyId), companyTimeZone(prisma, ctx.companyId), latestSignatureByContract(prisma, ctx.companyId)])
  const todayKey = localParts(serverNow(), timeZone).day
  const today = parseDay(todayKey) as Date
  const names = new Map(employees.map((e) => [e.id, `${e.lastName} ${e.firstName}`]))
  const without = employees.filter((e) => !contractAt(contracts.filter((c) => c.employeeId === e.id), today))
  return (
    <ZoneRetour rendu={Date.now()}>
    <div className="space-y-4">
      <div className="space-y-3">
        <PageBanner theme="planning" title="Planning horaire" subtitle="Les créneaux de chaque salarié, heure par heure" />
        <HrHoursTabs active="contrats" />
      </div>
      <MessageRetour><StockFlash params={params} /></MessageRetour>
      <p className="text-sm text-slate-500">Le contrat donne la durée de travail prévue par semaine. Elle sert à repérer les dépassements dans le planning et à compter les heures supplémentaires dans le rapport. La signature du contrat par le salarié se demande depuis sa fiche.</p>

      {employees.length === 0 ? (
        <Card><CardContent className="p-6 text-center text-sm text-slate-500">Aucun salarié actif. Créez d&apos;abord vos salariés dans <a href="/employes" className="text-pf-primary-ink underline">Employés</a>.</CardContent></Card>
      ) : (
        <Card><CardContent className="p-4">
          <h2 className="mb-3 text-sm font-semibold text-slate-900">Nouveau contrat</h2>
          <FormulaireRetour action={createContractAction} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="grid min-w-0 grid-cols-1 gap-1 text-sm font-medium text-slate-700 lg:col-span-2">Salarié
              <select name="employeeId" required defaultValue="" className={SELECT_CLASS}>
                <option value="" disabled>Choisir…</option>
                {employees.map((e) => <option key={e.id} value={e.id}>{e.lastName} {e.firstName}</option>)}
              </select>
            </label>
            <label className="grid min-w-0 grid-cols-1 gap-1 text-sm font-medium text-slate-700">Type
              <select name="type" required defaultValue="CDI" className={SELECT_CLASS}>
                {CONTRACT_TYPES.map((t) => <option key={t} value={t}>{CONTRACT_TYPE_LABEL[t]}</option>)}
              </select>
            </label>
            <label className="grid min-w-0 grid-cols-1 gap-1 text-sm font-medium text-slate-700">Heures par semaine
              <Input name="weeklyHours" required inputMode="decimal" maxLength={10} defaultValue="35" />
            </label>
            <label className="grid min-w-0 grid-cols-1 gap-1 text-sm font-medium text-slate-700">Début
              <Input name="startDate" type="date" required defaultValue={todayKey} />
            </label>
            <label className="grid min-w-0 grid-cols-1 gap-1 text-sm font-medium text-slate-700">Fin (obligatoire pour CDD et intérim)
              <Input name="endDate" type="date" />
            </label>
            <label className="grid min-w-0 grid-cols-1 gap-1 text-sm font-medium text-slate-700">Taux horaire brut (€, facultatif)
              <Input name="hourlyRate" inputMode="decimal" maxLength={12} placeholder="12,50" />
            </label>
            <label className="grid min-w-0 grid-cols-1 gap-1 text-sm font-medium text-slate-700">Base mensuelle brute (€, facultatif)
              <Input name="monthlyBase" inputMode="decimal" maxLength={14} placeholder="1 900" />
            </label>
            <div className="sm:col-span-2 lg:col-span-4"><Button type="submit">Enregistrer le contrat</Button></div>
          </FormulaireRetour>
        </CardContent></Card>
      )}

      {without.length > 0 && (
        <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
          {without.length} salarié{without.length > 1 ? "s" : ""} sans contrat en cours : {without.slice(0, 8).map((e) => `${e.lastName} ${e.firstName}`).join(", ")}{without.length > 8 ? "…" : ""}.
        </p>
      )}

      <Card><CardContent className="overflow-x-auto p-0">
        <table className="w-full min-w-[980px] text-sm">
          <caption className="px-3 py-2 text-left text-sm font-semibold text-slate-900">Contrats enregistrés</caption>
          <thead className="bg-slate-50 text-left text-xs text-slate-500">
            <tr>
              <th scope="col" className="px-3 py-2">Salarié</th><th scope="col" className="px-3 py-2">Type</th><th scope="col" className="px-3 py-2">Période</th>
              <th scope="col" className="px-3 py-2 text-right">Par semaine</th><th scope="col" className="px-3 py-2 text-right">Taux horaire</th><th scope="col" className="px-3 py-2 text-right">Base mensuelle</th>
              <th scope="col" className="px-3 py-2">Signature</th><th scope="col" className="px-3 py-2">Actions</th>
            </tr>
          </thead>
          <tbody>
            {contracts.length === 0 && <tr><td colSpan={8} className="px-3 py-8 text-center text-slate-400">Aucun contrat pour le moment.</td></tr>}
            {contracts.map((c) => {
              const current = c.startDate.getTime() <= today.getTime() && (!c.endDate || c.endDate.getTime() >= today.getTime())
              const last = signed.get(c.id)
              const sig = last ? signatureState(last, contractTerms(c), todayKey) : null
              return (
                <tr key={c.id} className="border-t align-top">
                  <td className="max-w-56 truncate px-3 py-2 font-medium text-slate-900">{names.get(c.employeeId) ?? "Salarié inactif"}</td>
                  <td className="px-3 py-2">
                    {CONTRACT_TYPE_LABEL[c.type]}
                    <span className={`ml-2 rounded-full px-2 py-0.5 text-xs font-medium ${current ? "bg-green-50 text-green-700" : "bg-slate-100 text-slate-600"}`}>{current ? "En cours" : c.startDate.getTime() > today.getTime() ? "À venir" : "Terminé"}</span>
                  </td>
                  <td className="px-3 py-2">Depuis le {longDay(c.startDate)}{c.endDate ? ` jusqu'au ${longDay(c.endDate)}` : ""}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmtWeekly(c.weeklyMinutes)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{c.hourlyRateCents === null ? "—" : `${fmtCents(c.hourlyRateCents)} €`}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{c.monthlyBaseCents === null ? "—" : `${fmtCents(c.monthlyBaseCents)} €`}</td>
                  <td className="px-3 py-2">
                    {sig ? <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${SIGNATURE_STATE_BADGE[sig]}`}>{SIGNATURE_STATE_LABEL[sig]}</span> : <span className="text-xs text-slate-400">Non demandée</span>}
                    {names.has(c.employeeId) && <a href={`/employes/${c.employeeId}`} className="mt-1 block text-xs text-pf-primary-ink underline">Fiche du salarié</a>}
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap items-end gap-2">
                      <FormulaireRetour action={setContractEndAction} className="flex items-end gap-1">
                        <input type="hidden" name="contractId" value={c.id} />
                        <label className="grid gap-0.5 text-xs text-slate-600">Date de fin
                          <Input name="endDate" type="date" defaultValue={c.endDate ? formatDay(c.endDate) : ""} className="h-8 w-36" />
                        </label>
                        <Button type="submit" size="sm" variant="outline">Appliquer</Button>
                      </FormulaireRetour>
                      <FormulaireRetour action={deleteContractAction} className="flex items-center gap-1">
                        <input type="hidden" name="contractId" value={c.id} />
                        <label className="flex items-center gap-1 text-xs text-slate-600"><input type="checkbox" name="confirm" value="oui" required /> Supprimer</label>
                        <Button type="submit" size="sm" variant="outline">OK</Button>
                      </FormulaireRetour>
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </CardContent></Card>
    </div>
    </ZoneRetour>
  )
}
