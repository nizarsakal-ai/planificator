// Heures RH, lot 7 : le contrat du salarié, visible et modifiable depuis sa fiche (administrateurs seulement ; la page
// vérifie le rôle et le drapeau avant de rendre cette carte, et chaque action revérifie tout côté serveur).
import { prisma } from "@/lib/prisma"
import { serverNow } from "@/lib/billing/clock"
import { CONTRACT_TYPES, CONTRACT_TYPE_LABEL, fmtCents, fmtWeekly, formatDay, localParts, longDay, parseDay, type ContractLike } from "@/lib/hr-hours/hr-hours.core"
import { companyTimeZone } from "@/lib/hr-hours/hr-hours.service"
import { createContractAction, deleteContractAction, updateContractAction } from "@/lib/actions/hr-hours.actions"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { SELECT_CLASS, StockFlash } from "@/components/stock/StockFlash"
import { FormulaireRetour, MessageRetour, ZoneRetour } from "@/components/crm/RetourFormulaire"

const LABEL = "grid min-w-0 grid-cols-1 gap-1 text-sm font-medium text-slate-700"
const euros = (cents: number | null) => (cents === null ? "" : (cents / 100).toFixed(2).replace(".", ","))
const hours = (minutes: number) => String(minutes / 60).replace(".", ",")

function Fields({ c, today }: { c?: ContractLike; today: string }) {
  return (
    <>
      <label className={LABEL}>Type
        <select name="type" required defaultValue={c?.type ?? "CDI"} className={SELECT_CLASS}>
          {CONTRACT_TYPES.map((t) => <option key={t} value={t}>{CONTRACT_TYPE_LABEL[t]}</option>)}
        </select>
      </label>
      <label className={LABEL}>Heures par semaine<Input name="weeklyHours" required inputMode="decimal" maxLength={10} defaultValue={c ? hours(c.weeklyMinutes) : "35"} /></label>
      <label className={LABEL}>Début<Input name="startDate" type="date" required defaultValue={c ? formatDay(c.startDate) : today} /></label>
      <label className={LABEL}>Fin (obligatoire pour CDD et intérim)<Input name="endDate" type="date" defaultValue={c?.endDate ? formatDay(c.endDate) : ""} /></label>
      <label className={LABEL}>Taux horaire brut (€, facultatif)<Input name="hourlyRate" inputMode="decimal" maxLength={12} defaultValue={euros(c?.hourlyRateCents ?? null)} placeholder="12,50" /></label>
      <label className={LABEL}>Base mensuelle brute (€, facultatif)<Input name="monthlyBase" inputMode="decimal" maxLength={14} defaultValue={euros(c?.monthlyBaseCents ?? null)} placeholder="1 900" /></label>
    </>
  )
}

export async function EmployeeContractCard({ companyId, employeeId, active, params }: { companyId: string; employeeId: string; active: boolean; params: Record<string, string | string[] | undefined> }) {
  const [rows, timeZone] = await Promise.all([
    prisma.employeeContract.findMany({ where: { companyId, employeeId }, orderBy: [{ startDate: "desc" }], take: 50, select: { id: true, employeeId: true, type: true, startDate: true, endDate: true, weeklyMinutes: true, hourlyRateCents: true, monthlyBaseCents: true } }),
    companyTimeZone(prisma, companyId),
  ])
  const contracts = rows as ContractLike[]
  const todayKey = localParts(serverNow(), timeZone).day
  const today = parseDay(todayKey) as Date
  const state = (c: ContractLike) => (c.startDate.getTime() > today.getTime() ? "À venir" : !c.endDate || c.endDate.getTime() >= today.getTime() ? "En cours" : "Terminé")
  return (
    <ZoneRetour rendu={Date.now()}>
      <Card><CardContent className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900">Contrat de travail</h2>
          <a href="/planning-horaire/contrats" className="text-xs text-pf-primary-ink underline">Tous les contrats</a>
        </div>
        <MessageRetour><StockFlash params={params} /></MessageRetour>
        {contracts.length === 0 && <p className="text-sm text-slate-500">Aucun contrat enregistré. La durée hebdomadaire du contrat sert au planning horaire et au rapport d&apos;heures.</p>}
        <ul className="space-y-2">
          {contracts.map((c) => (
            <li key={c.id} className="rounded-md border border-slate-200 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium text-slate-900">{CONTRACT_TYPE_LABEL[c.type]}</span>
                <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${state(c) === "En cours" ? "bg-green-50 text-green-700" : "bg-slate-100 text-slate-600"}`}>{state(c)}</span>
              </div>
              <p className="mt-1 text-sm text-slate-600">
                Depuis le {longDay(c.startDate)}{c.endDate ? ` jusqu'au ${longDay(c.endDate)}` : ""} · {fmtWeekly(c.weeklyMinutes)}
                {c.hourlyRateCents !== null ? ` · ${fmtCents(c.hourlyRateCents)} € de l'heure` : ""}{c.monthlyBaseCents !== null ? ` · ${fmtCents(c.monthlyBaseCents)} € par mois` : ""}
              </p>
              <details className="mt-2">
                <summary className="cursor-pointer text-xs font-medium text-pf-primary-ink underline">Modifier ce contrat</summary>
                <FormulaireRetour action={updateContractAction} className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <input type="hidden" name="contractId" value={c.id} />
                  <Fields c={c} today={todayKey} />
                  <div className="sm:col-span-2"><Button type="submit">Enregistrer les changements</Button></div>
                </FormulaireRetour>
                <FormulaireRetour action={deleteContractAction} className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                  <input type="hidden" name="contractId" value={c.id} />
                  <label className="flex items-center gap-1.5 text-xs text-slate-600"><input type="checkbox" name="confirm" value="oui" required /> Supprimer ce contrat (saisi par erreur)</label>
                  <Button type="submit" size="sm" variant="outline">Supprimer</Button>
                </FormulaireRetour>
              </details>
            </li>
          ))}
        </ul>
        {active && (
          <details open={contracts.length === 0}>
            <summary className="cursor-pointer text-sm font-medium text-pf-primary-ink underline">Ajouter un contrat</summary>
            <FormulaireRetour action={createContractAction} className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <input type="hidden" name="employeeId" value={employeeId} />
              <Fields today={todayKey} />
              <div className="sm:col-span-2"><Button type="submit">Enregistrer le contrat</Button></div>
            </FormulaireRetour>
            <p className="mt-2 text-xs text-slate-500">Deux contrats ne peuvent pas se chevaucher : mettez d&apos;abord une date de fin au contrat en cours.</p>
          </details>
        )}
      </CardContent></Card>
    </ZoneRetour>
  )
}
