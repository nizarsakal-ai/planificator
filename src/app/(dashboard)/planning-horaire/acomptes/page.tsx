// Heures RH, lot 4 : acomptes sur salaire. Drapeaux HR_HOURS_ENABLED et HR_PAYROLL_ENABLED + ADMIN/SUPER_ADMIN.
// Le responsable enregistre la demande d'un salarié, l'accorde ou la refuse ; un acompte accordé est retenu dans la
// pré-paie du mois choisi. Aucun versement n'est fait par l'application.
import type { Metadata } from "next"
import { PageBanner } from "@/components/layout/PageBanner"
import { prisma } from "@/lib/prisma"
import { serverNow } from "@/lib/billing/clock"
import { parisToday } from "@/lib/equipment/equipment.core"
import { hrPayrollPageAccess } from "@/lib/hr-hours/access"
import { listAdvances } from "@/lib/payroll-prep/payroll-detail.service"
import { ADVANCE_STATUS_LABEL, advanceMonths } from "@/lib/payroll-prep/payroll-detail.core"
import { eurosPlain, periodLabel } from "@/lib/payroll-prep/prepay.core"
import { createAdvanceAction, decideAdvanceAction, deleteAdvanceAction } from "@/lib/actions/hr-payroll.actions"
import { AdminOnlyNotice } from "@/components/stock/AdminOnlyNotice"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { SELECT_CLASS, StockFlash } from "@/components/stock/StockFlash"
import { FormulaireRetour, MessageRetour, ZoneRetour } from "@/components/crm/RetourFormulaire"
import { HrHoursTabs } from "@/components/hr-hours/HrHoursTabs"

export const metadata: Metadata = { title: "Acomptes sur salaire" }

const LABEL = "grid min-w-0 grid-cols-1 gap-1 text-sm font-medium text-slate-700"
const BADGE = { PENDING: "bg-amber-100 text-amber-800", APPROVED: "bg-emerald-100 text-emerald-800", REJECTED: "bg-slate-100 text-slate-600" } as const
const monthName = (value: string) => periodLabel(Number(value.slice(0, 4)), Number(value.slice(5, 7)))

export default async function HrAdvancesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await hrPayrollPageAccess()
  if (!ctx) return <AdminOnlyNotice />
  const params = await searchParams
  const v = await listAdvances(prisma, ctx.companyId)
  const months = advanceMonths(parisToday(serverNow()))
  const pending = v.rows.filter((r) => r.status === "PENDING").length
  return (
    <ZoneRetour rendu={Date.now()}>
    <div className="space-y-4">
      <div className="space-y-3">
        <PageBanner theme="planning" title="Planning horaire" subtitle="Les créneaux de chaque salarié, heure par heure" />
        <HrHoursTabs active="acomptes" />
      </div>
      <MessageRetour><StockFlash params={params} /></MessageRetour>
      <p className="text-sm text-slate-500">
        Un acompte est une avance sur le salaire du mois. Enregistrez la demande, puis accordez-la ou refusez-la : un acompte accordé est repris dans la pré-paie du mois choisi.
        L&apos;application ne verse rien : le paiement reste à faire par vos soins.
      </p>

      <Card><CardContent className="p-4">
        <h2 className="mb-3 text-sm font-semibold text-slate-900">Nouvelle demande</h2>
        {v.employees.length === 0 ? <p className="text-sm text-slate-400">Aucun salarié actif.</p> : (
          <FormulaireRetour action={createAdvanceAction} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_2fr_auto] lg:items-end">
            <label className={LABEL}>Salarié
              <select name="employeeId" required defaultValue="" className={SELECT_CLASS}><option value="" disabled>Choisir…</option>{v.employees.map((e) => <option key={e.id} value={e.id}>{e.label}</option>)}</select>
            </label>
            <label className={LABEL}>Mois de paie
              <select name="month" required defaultValue={months[1]} className={`${SELECT_CLASS} capitalize`}>{months.map((m) => <option key={m} value={m}>{monthName(m)}</option>)}</select>
            </label>
            <label className={LABEL}>Montant (€)<Input name="amount" required inputMode="decimal" maxLength={30} placeholder="300,00" /></label>
            <label className={LABEL}>Note (facultative)<Input name="note" maxLength={200} placeholder="Motif, date du versement…" /></label>
            <Button type="submit">Enregistrer</Button>
          </FormulaireRetour>
        )}
      </CardContent></Card>

      <Card><CardContent className="relative overflow-x-auto p-0">
        <table className="w-full min-w-[720px] text-sm">
          <caption className="px-3 py-2 text-left text-sm font-semibold text-slate-900">Acomptes ({pending} en attente)</caption>
          <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
            <tr><th scope="col" className="px-3 py-2">Salarié</th><th scope="col" className="px-3 py-2">Mois de paie</th><th scope="col" className="px-3 py-2 text-right">Montant (€)</th><th scope="col" className="px-3 py-2">Note</th><th scope="col" className="px-3 py-2">État</th><th scope="col" className="px-3 py-2"><span className="sr-only">Actions</span></th></tr>
          </thead>
          <tbody>
            {v.rows.length === 0 && <tr><td colSpan={6} className="px-3 py-8 text-center text-slate-400">Aucun acompte pour l&apos;instant.</td></tr>}
            {v.rows.map((r) => (
              <tr key={r.id} className="border-t align-top">
                <td className="px-3 py-2 font-medium text-slate-900">{r.employee}</td>
                <td className="px-3 py-2 first-letter:uppercase">{periodLabel(r.year, r.month)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{eurosPlain(r.amountCents)}</td>
                <td className="max-w-[18rem] break-words px-3 py-2 text-slate-600">{r.note ?? "–"}</td>
                <td className="px-3 py-2"><span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${BADGE[r.status]}`}>{ADVANCE_STATUS_LABEL[r.status]}</span></td>
                <td className="px-3 py-2">
                  {r.locked ? <span className="text-xs text-slate-500">Paie du mois clôturée</span> : (
                    <div className="flex flex-wrap justify-end gap-2">
                      {r.status === "PENDING" && <>
                        <FormulaireRetour action={decideAdvanceAction}><input type="hidden" name="advanceId" value={r.id} /><input type="hidden" name="decision" value="APPROVED" /><Button type="submit" size="sm">Accorder</Button></FormulaireRetour>
                        <FormulaireRetour action={decideAdvanceAction}><input type="hidden" name="advanceId" value={r.id} /><input type="hidden" name="decision" value="REJECTED" /><Button type="submit" size="sm" variant="outline">Refuser</Button></FormulaireRetour>
                      </>}
                      <FormulaireRetour action={deleteAdvanceAction}><input type="hidden" name="advanceId" value={r.id} /><Button type="submit" size="sm" variant="outline" aria-label={`Supprimer l'acompte de ${r.employee}`}>Supprimer</Button></FormulaireRetour>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </CardContent></Card>
    </div>
    </ZoneRetour>
  )
}
