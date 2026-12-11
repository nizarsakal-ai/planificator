// Heures RH, lot 2 : règles de congés de la société, une par type (congés payés, RTT, repos compensateur).
// Drapeaux HR_HOURS_ENABLED et HR_LEAVE_ENABLED + ADMIN/SUPER_ADMIN.
import type { Metadata } from "next"
import { PageBanner } from "@/components/layout/PageBanner"
import { prisma } from "@/lib/prisma"
import { hrLeavePageAccess } from "@/lib/hr-hours/access"
import { COUNTING_METHODS, COUNTING_METHOD_LABEL, LEAVE_KIND_LABEL, MONTH_NAMES, daysFieldValue, type LeaveKind } from "@/lib/hr-hours/leave.core"
import { getPolicies } from "@/lib/hr-hours/leave.service"
import { saveLeavePolicyAction } from "@/lib/actions/hr-leave.actions"
import { AdminOnlyNotice } from "@/components/stock/AdminOnlyNotice"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { SELECT_CLASS, StockFlash } from "@/components/stock/StockFlash"
import { FormulaireRetour, MessageRetour, ZoneRetour } from "@/components/crm/RetourFormulaire"
import { HrHoursTabs } from "@/components/hr-hours/HrHoursTabs"

export const metadata: Metadata = { title: "Règles de congés" }

const LABEL = "grid min-w-0 grid-cols-1 gap-1 text-sm font-medium text-slate-700"
const HINT: Record<LeaveKind, string> = {
  VACATION: "Droit commun : 2,5 jours ouvrables acquis par mois, 30 au plus, sur une période qui commence le 1er juin.",
  RTT: "Jours accordés pour la période, au prorata du temps de présence. Indiquez la dotation prévue par votre accord.",
  COMP_REST: "Aucune acquisition automatique pour le moment : les jours se créditent par un ajustement dans l'onglet Congés.",
}

export default async function HrLeaveRulesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await hrLeavePageAccess()
  if (!ctx) return <AdminOnlyNotice />
  const params = await searchParams
  const policies = await getPolicies(prisma, ctx.companyId)
  return (
    <ZoneRetour rendu={Date.now()}>
    <div className="space-y-4">
      <div className="space-y-3">
        <PageBanner theme="planning" title="Planning horaire" subtitle="Les créneaux de chaque salarié, heure par heure" />
        <HrHoursTabs active="regles" />
      </div>
      <MessageRetour><StockFlash params={params} /></MessageRetour>
      <p className="text-sm text-slate-500">Une règle par type de congé. Un type désactivé n&apos;est plus proposé dans les demandes d&apos;absence et n&apos;apparaît plus dans les soldes ; les absences déjà saisies sont conservées.</p>

      {policies.map((p) => (
        <Card key={p.kind}><CardContent className="p-4">
          <div className="mb-1 flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold text-slate-900">{LEAVE_KIND_LABEL[p.kind]}</h2>
            <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${p.enabled ? "bg-green-50 text-green-700" : "bg-slate-100 text-slate-600"}`}>{p.enabled ? "Actif" : "Désactivé"}</span>
            {!p.saved && <span className="text-xs text-slate-500">Valeurs par défaut, jamais enregistrées</span>}
          </div>
          <p className="mb-3 text-xs text-slate-500">{HINT[p.kind]}</p>
          <FormulaireRetour action={saveLeavePolicyAction} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <input type="hidden" name="kind" value={p.kind} />
            <label className={`${LABEL} lg:col-span-2`}>Décompte des jours
              <select name="countingMethod" required defaultValue={p.countingMethod} className={SELECT_CLASS}>
                {COUNTING_METHODS.map((m) => <option key={m} value={m}>{COUNTING_METHOD_LABEL[m]}</option>)}
              </select>
            </label>
            <label className={LABEL}>Acquis par mois (jours)
              <Input name="accrualPerMonth" inputMode="decimal" maxLength={8} defaultValue={daysFieldValue(p.accrualPerMonthX100)} />
            </label>
            <label className={LABEL}>Plafond de l&apos;acquis (jours)
              <Input name="annualCap" inputMode="decimal" maxLength={8} defaultValue={p.annualCapX100 === null ? "" : daysFieldValue(p.annualCapX100)} placeholder="Sans plafond" />
            </label>
            <label className={LABEL}>Dotation de la période (jours)
              <Input name="annualAllowance" inputMode="decimal" maxLength={8} defaultValue={daysFieldValue(p.annualAllowanceX100)} />
            </label>
            <label className={LABEL}>Report des jours non pris (jours)
              <Input name="carryOverCap" inputMode="decimal" maxLength={8} defaultValue={p.carryOverCapX100 === null ? "" : daysFieldValue(p.carryOverCapX100)} placeholder="Aucun report" aria-describedby={`report-${p.kind}`} />
              <span id={`report-${p.kind}`} className="text-xs font-normal text-slate-500">Au plus, d&apos;une période sur la suivante. Vide : rien n&apos;est reporté.</span>
            </label>
            <label className={`${LABEL} lg:col-span-2`}>La période commence le 1er
              <select name="periodStartMonth" required defaultValue={String(p.periodStartMonth)} className={`${SELECT_CLASS} capitalize`}>
                {MONTH_NAMES.map((m, i) => <option key={m} value={String(i + 1)}>{m}</option>)}
              </select>
            </label>
            <label className="flex items-center gap-2 text-sm text-slate-700 lg:col-span-2"><input type="checkbox" name="allowAnticipated" value="oui" defaultChecked={p.allowAnticipated} /> Autoriser la prise des jours en cours d&apos;acquisition</label>
            <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" name="enabled" value="oui" defaultChecked={p.enabled} /> Type actif</label>
            <div className="sm:col-span-2 lg:col-span-5"><Button type="submit">Enregistrer la règle</Button></div>
          </FormulaireRetour>
        </CardContent></Card>
      ))}
      <p className="text-xs text-slate-500">Ces règles sont les valeurs légales par défaut ; votre convention collective ou votre accord d&apos;entreprise peut en prévoir d&apos;autres. À contrôler.</p>
    </div>
    </ZoneRetour>
  )
}
