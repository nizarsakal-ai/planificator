// Lot H Planificator V2 : une période de pré-paie — variables par salarié, contrôles, primes et frais saisis,
// clôture (instantané figé) et export CSV. Aucun calcul de paie. Drapeau PAYROLL_PREP_ENABLED + ADMIN/SUPER_ADMIN.
// Portage sur 90ae644 : refus rendu sur place avant toute lecture (AdminOnlyNotice), retour explicite E4 (ZoneRetour,
// MessageRetour, FormulaireRetour), liens HTML natifs (liste, export).
import { notFound } from "next/navigation"
import { prisma } from "@/lib/prisma"
import { prepayPageAccess } from "@/lib/payroll-prep/access"
import { AdminOnlyNotice } from "@/components/stock/AdminOnlyNotice"
import { ABSENCE_KINDS, ABSENCE_LABEL, ANOMALY_LABEL, VARIABLE_LABEL, daysPlain, eurosPlain, hoursDecimal, periodLabel, type VariableKind } from "@/lib/payroll-prep/prepay.core"
import { getPeriodView } from "@/lib/payroll-prep/queries"
import { isHrPayrollEnabled } from "@/lib/hr-hours/hr-payroll-feature-flag"
import { buildPayrollExport, elementLabel } from "@/lib/payroll-prep/payroll-detail.core"
import { rulesFromRow, rulesSentence, timeRulesSentence } from "@/lib/hr-hours/hours-rules.core"
import { PUBLIC_HOLIDAY_NAMES } from "@/lib/hr-hours/leave.core"
import { ANNUAL_OVERTIME_QUOTA_MINUTES } from "@/lib/hr-hours/hr-hours.core"
import { remainingRestMinutes } from "@/lib/hr-hours/mandatory-rest.core"
import { getExportSettings } from "@/lib/payroll-prep/payroll-detail.service"
import { addVariableAction, closePeriodAction, importExpenseReportsAction, removeVariableAction } from "@/lib/actions/payroll-prep.actions"
import { previewExpenseImport } from "@/lib/payroll-prep/prepay.service"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { SELECT_CLASS, StockFlash } from "@/components/stock/StockFlash"
import { FormulaireRetour, MessageRetour, ZoneRetour } from "@/components/crm/RetourFormulaire"

const ID = /^[A-Za-z0-9_-]{1,64}$/

export default async function PeriodPage({ params, searchParams }: { params: Promise<{ periodId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await prepayPageAccess()
  // Rôle ou société non habilités : refus rendu sur place, avant toute lecture métier (modèle des lots A et B).
  if (!ctx) return <AdminOnlyNotice />
  const { periodId } = await params
  const sp = await searchParams
  if (!ID.test(periodId)) notFound()
  const v = await getPeriodView(prisma, ctx.companyId, periodId)
  if (!v) notFound()
  const open = v.period.status === "OPEN"
  const blocking = v.anomalies.filter((a) => a.blocking).length
  const names = new Map(v.lines.map((l) => [l.employeeId, l.name]))
  // Heures RH, lot 4 : détail des heures, acomptes et export pour le logiciel de paie (drapeau HR_PAYROLL_ENABLED).
  const payroll = isHrPayrollEnabled()
  const detailed = payroll && v.lines.some((l) => l.hours)
  // Lot 32 : notes de frais validées du mois pas encore reprises (période ouverte, heures RH allumées).
  const expenses = payroll && open ? await previewExpenseImport(prisma, ctx.companyId, v.period) : null
  // Lot 23 : règles de la convention appliquées au calcul de cette période (gardées avec elle) ; absentes : règle légale.
  const rates = v.lines.find((l) => l.hours?.rules)?.hours?.rules ?? null
  // Lot 24 : règles complètes de la période (une période d'avant ce lot garde la plage de nuit et les jours fériés légaux).
  const rules = rulesFromRow(rates)
  const settings = payroll ? await getExportSettings(prisma, ctx.companyId) : null
  const exportCheck = settings ? buildPayrollExport({ year: v.period.year, month: v.period.month, lines: v.lines, codes: settings.codes, numbers: settings.numbers }) : null
  const employees = open ? await prisma.employee.findMany({ where: { companyId: ctx.companyId, active: true }, orderBy: [{ lastName: "asc" }, { firstName: "asc" }], take: 500, select: { id: true, firstName: true, lastName: true } }) : []

  return (
    <ZoneRetour rendu={Date.now()}>
    <div className="space-y-4">
      <div>
        <a href="/pre-paie" className="text-xs text-pf-primary-ink underline">← Pré-paie</a>
        <h1 className="text-2xl font-bold text-slate-900">Pré-paie · {periodLabel(v.period.year, v.period.month)}</h1>
        <p className="text-sm text-slate-500">{open ? "Ouverte : variables calculées en direct (provisoires)" : "Clôturée : variables figées"} · <a href={`/pre-paie/${v.period.id}/export`} className="text-pf-primary-ink underline">Exporter (CSV{open ? ", provisoire" : ""})</a>{payroll && <> · <a href={`/pre-paie/${v.period.id}/export?format=paie`} className="text-pf-primary-ink underline">Exporter pour le logiciel de paie{open ? " (provisoire)" : ""}</a>{" · "}<a href={`/pre-paie/${v.period.id}/export?format=detail`} className="text-pf-primary-ink underline" title="Une ligne par salarié : heures normales, complémentaires, supplémentaires, nuit, jour férié, 1er mai, dimanche, heures supplémentaires depuis le 1er janvier, repos dû, pris et restant, acomptes">Détail des heures (CSV{open ? ", provisoire" : ""})</a> · <a href="/pre-paie/reglages" className="text-pf-primary-ink underline">Réglages de l&apos;export</a></>}</p>
      </div>
      <MessageRetour><StockFlash params={sp} /></MessageRetour>
      {!v.intact && <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">Empreinte de l&apos;instantané non conforme : export bloqué.</p>}

      <Card><CardContent className="overflow-x-auto p-0">
        <table className="w-full text-sm">
          <caption className="px-3 py-2 text-left text-sm font-semibold text-slate-900">Variables par salarié</caption>
          <thead className="bg-slate-50 text-left text-xs text-slate-500"><tr>
            <th scope="col" className="px-3 py-2">Salarié</th><th scope="col" className="px-3 py-2 text-right">Heures</th><th scope="col" className="px-3 py-2 text-right">Jours</th>
            {ABSENCE_KINDS.map((k) => <th key={k} scope="col" className="px-3 py-2 text-right">{ABSENCE_LABEL[k]} (j)</th>)}
            <th scope="col" className="px-3 py-2 text-right">Primes (€)</th><th scope="col" className="px-3 py-2 text-right">Frais (€)</th>
          </tr></thead>
          <tbody>
            {v.lines.length === 0 && <tr><td colSpan={10} className="px-3 py-8 text-center text-slate-400">Aucun salarié.</td></tr>}
            {v.lines.map((l) => (
              <tr key={l.employeeId} className="border-t tabular-nums">
                <td className="px-3 py-2">{l.name}</td><td className="px-3 py-2 text-right">{hoursDecimal(l.workedMinutes)}</td><td className="px-3 py-2 text-right">{l.workedDays}</td>
                {ABSENCE_KINDS.map((k) => <td key={k} className="px-3 py-2 text-right">{daysPlain(l.absenceDays[k])}</td>)}
                <td className="px-3 py-2 text-right">{eurosPlain(l.bonusCents)}</td><td className="px-3 py-2 text-right">{eurosPlain(l.expenseCents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="px-3 py-2 text-xs text-slate-500">Absences validées en jours ouvrés du lundi au vendredi ; jours fériés non déduits.</p>
      </CardContent></Card>

      {payroll && (
        <Card><CardContent className="overflow-x-auto p-0">
          <table className="w-full text-sm">
            <caption className="px-3 py-2 text-left text-sm font-semibold text-slate-900">Détail des heures et acomptes</caption>
            <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500"><tr>
              <th scope="col" className="px-3 py-2">Salarié</th><th scope="col" className="px-3 py-2 text-right">Normales</th><th scope="col" className="px-3 py-2 text-right">Compl.</th><th scope="col" className="px-3 py-2 text-right">{rates?.overtimeRatePct != null ? `Supp. ${rates.overtimeRatePct} %` : "Supp. 25 %"}</th><th scope="col" className="px-3 py-2 text-right">Supp. 50 %</th><th scope="col" className="px-3 py-2 text-right">Dont nuit</th><th scope="col" className="px-3 py-2 text-right"><abbr title="Dont heures travaillées un jour férié" className="no-underline">Dont férié</abbr></th><th scope="col" className="px-3 py-2 text-right">Acomptes (€)</th>
            </tr></thead>
            <tbody>
              {!detailed && <tr><td colSpan={8} className="px-3 py-6 text-center text-slate-400">{v.lines.length === 0 ? "Aucun salarié." : "Détail indisponible : cette période a été clôturée avant la mise en service du détail des heures."}</td></tr>}
              {detailed && v.lines.map((l) => (
                <tr key={l.employeeId} className="border-t tabular-nums">
                  <td className="px-3 py-2">{l.name}</td>
                  <td className="px-3 py-2 text-right">{hoursDecimal(l.hours?.normalMinutes ?? 0)}</td><td className="px-3 py-2 text-right">{hoursDecimal(l.hours?.complementaryMinutes ?? 0)}{(l.hours?.complementary25Minutes ?? 0) > 0 && <span className="block text-xs text-slate-500">dont {hoursDecimal(l.hours?.complementary25Minutes ?? 0)} à 25 %</span>}{(l.hours?.complementaryOverThirdWeeks ?? 0) > 0 ? <span className="block whitespace-nowrap text-xs font-semibold text-red-700">Au-delà du tiers : {l.hours?.complementaryOverThirdWeeks} sem.</span> : (l.hours?.complementaryOverTenthWeeks ?? 0) > 0 && l.hours?.rules?.complementaryCap !== "THIRD" && <span className="block whitespace-nowrap text-xs font-semibold text-amber-800">Au-delà du dixième : {l.hours?.complementaryOverTenthWeeks} sem.</span>}</td><td className="px-3 py-2 text-right">{hoursDecimal(l.hours?.overtime25Minutes ?? 0)}</td>
                  <td className="px-3 py-2 text-right">{hoursDecimal(l.hours?.overtime50Minutes ?? 0)}{(l.hours?.yearOvertimeMinutes ?? 0) > 0 && <span className={`block whitespace-nowrap text-xs ${(l.hours?.yearOvertimeMinutes ?? 0) > (l.hours?.yearOvertimeQuotaMinutes ?? ANNUAL_OVERTIME_QUOTA_MINUTES) ? "font-semibold text-red-700" : "text-slate-500"}`} title={`Heures supplémentaires pointées depuis le 1er janvier, contingent annuel de ${(l.hours?.yearOvertimeQuotaMinutes ?? ANNUAL_OVERTIME_QUOTA_MINUTES) / 60} h (règle légale : 220 h ; réglable dans les réglages de la pré-paie) ; au-delà, contrepartie obligatoire en repos`}>Année : {hoursDecimal(l.hours?.yearOvertimeMinutes ?? 0)} / {(l.hours?.yearOvertimeQuotaMinutes ?? ANNUAL_OVERTIME_QUOTA_MINUTES) / 60}</span>}{(l.hours?.mandatoryRestMinutes ?? 0) > 0 && <span className="block whitespace-nowrap text-xs font-semibold text-red-700" title="Contrepartie obligatoire en repos pour les heures au-delà du contingent : 50 % jusqu'à 20 salariés, 100 % au-delà (règle légale par défaut ; votre convention peut prévoir autre chose)">Repos dû : {hoursDecimal(l.hours?.mandatoryRestMinutes ?? 0)}</span>}{(l.hours?.mandatoryRestMinutes ?? 0) > 0 && l.hours?.restTakenMinutes !== undefined && <span className="block whitespace-nowrap text-xs text-slate-600" title="Repos compensateurs validés pris depuis le 1er janvier (une journée = durée hebdomadaire du contrat ÷ 5)">pris {hoursDecimal(l.hours.restTakenMinutes)} · reste {hoursDecimal(remainingRestMinutes(l.hours.mandatoryRestMinutes ?? 0, l.hours.restTakenMinutes))}</span>}</td><td className="px-3 py-2 text-right">{hoursDecimal(l.hours?.nightMinutes ?? 0)}{(l.hours?.sundayMinutes ?? 0) > 0 && <span className="block text-xs text-slate-500" title="Heures pointées un dimanche, déjà comptées dans les autres colonnes ; majoration selon votre convention ou le contrat. Pas encore d'élément à part dans l'export.">Dimanche : {hoursDecimal(l.hours?.sundayMinutes ?? 0)}</span>}</td><td className="px-3 py-2 text-right">{hoursDecimal(l.hours?.holidayMinutes ?? 0)}{(l.hours?.mayDayMinutes ?? 0) > 0 && <span className="block text-xs font-semibold text-red-700" title="Le 1er mai est chômé ; travaillé, il est payé double. Pas encore d'élément à part dans l'export : à reporter dans le logiciel de paie.">1er mai : {hoursDecimal(l.hours?.mayDayMinutes ?? 0)}</span>}</td>
                  <td className="px-3 py-2 text-right">{eurosPlain(l.advanceCents ?? "0")}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="px-3 py-2 text-xs text-slate-500">
            Règle par défaut, à faire contrôler par votre cabinet comptable : heures supplémentaires comptées par semaine entière terminée dans le mois, au-delà de la durée du contrat (les 8 premières à 25 %, les suivantes à 50 %). « Dont nuit » et « Dont férié » : heures pointées, déjà comptées dans les autres colonnes, sans majoration calculée. {timeRulesSentence(rules, PUBLIC_HOLIDAY_NAMES)}
            Sans contrat, aucune heure supplémentaire n&apos;est calculée. Temps partiel (contrat sous 35 h) : les heures entre le contrat et 35 h sont complémentaires (« Compl. ») ; une semaine au-delà du plafond est signalée. Calcul de cette période : {rulesSentence(rules)} Aucun salaire ni cotisation n&apos;est calculé.
          </p>
        </CardContent></Card>
      )}

      {exportCheck && (exportCheck.missingCodes.length > 0 || exportCheck.missingNumbers.length > 0) && (
        <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <p className="font-medium">L&apos;export pour le logiciel de paie sera incomplet ({exportCheck.rows} ligne{exportCheck.rows > 1 ? "s" : ""} exportable{exportCheck.rows > 1 ? "s" : ""}).</p>
          {exportCheck.missingCodes.length > 0 && <p>Éléments sans code : {exportCheck.missingCodes.map((e) => elementLabel(e, rules)).join(" ; ")}.</p>}
          {exportCheck.missingNumbers.length > 0 && <p>Salariés sans matricule : {exportCheck.missingNumbers.slice(0, 20).join(" ; ")}{exportCheck.missingNumbers.length > 20 ? ` ; et ${exportCheck.missingNumbers.length - 20} autre(s)` : ""}.</p>}
          <p><a href="/pre-paie/reglages" className="underline">Compléter les réglages de l&apos;export</a></p>
        </div>
      )}

      <Card><CardContent className="space-y-2 p-4">
        <h2 className="text-sm font-semibold text-slate-900">Contrôles ({blocking} bloquant{blocking > 1 ? "s" : ""}, {v.anomalies.length - blocking} signalé{v.anomalies.length - blocking > 1 ? "s" : ""})</h2>
        {v.anomalies.length === 0 ? <p className="text-sm text-slate-400">Aucun écart.</p> : (
          <ul className="space-y-1 text-sm">{v.anomalies.map((a, i) => <li key={i} className={a.blocking ? "text-red-700" : "text-amber-700"}>{a.day} · {names.get(a.employeeId) ?? a.employeeId} · {ANOMALY_LABEL[a.code]}{a.blocking ? " (bloquant)" : ""}</li>)}</ul>
        )}
      </CardContent></Card>

      <Card><CardContent className="space-y-3 p-4">
        <h2 className="text-sm font-semibold text-slate-900">Primes et frais saisis</h2>
        {open && <p className="text-xs text-slate-500">Liste limitée aux 500 premiers salariés actifs par ordre alphabétique.</p>}
        {v.variables.length === 0 ? <p className="text-sm text-slate-400">Aucune variable saisie.</p> : (
          <ul className="space-y-1 text-sm">{v.variables.map((x) => (
            <li key={x.id} className="flex flex-wrap items-center gap-2">
              {x.employee.lastName} {x.employee.firstName} · {VARIABLE_LABEL[x.kind as VariableKind]} « {x.label} » · {eurosPlain(x.amountCents.toString())} €
              {open && <FormulaireRetour action={removeVariableAction}><input type="hidden" name="periodId" value={v.period.id} /><input type="hidden" name="variableId" value={x.id} /><Button type="submit" size="sm" variant="outline">Supprimer</Button></FormulaireRetour>}
            </li>
          ))}</ul>
        )}
        {expenses && (expenses.count > 0 || expenses.invalid > 0) && (
          <FormulaireRetour action={importExpenseReportsAction} className="flex flex-wrap items-center gap-2 rounded-md border border-sky-200 bg-sky-50 px-3 py-2">
            <input type="hidden" name="periodId" value={v.period.id} />
            <span className="text-sm text-sky-900">
              {expenses.count > 0 ? `Notes de frais validées de ce mois pas encore reprises : ${expenses.count} (${eurosPlain(expenses.totalCents.toString())} €).` : "Aucune note de frais à reprendre."}
              {expenses.invalid > 0 ? ` ${expenses.invalid} note(s) au montant invalide.` : ""}
            </span>
            {expenses.count > 0 && <Button type="submit" size="sm" variant="outline">Reprendre en « Frais »</Button>}
          </FormulaireRetour>
        )}
        {open && (
          <FormulaireRetour action={addVariableAction} className="grid gap-2 sm:grid-cols-4">
            <input type="hidden" name="periodId" value={v.period.id} />
            <select name="employeeId" required defaultValue="" className={SELECT_CLASS} aria-label="Salarié"><option value="" disabled>Salarié…</option>{employees.map((e) => <option key={e.id} value={e.id}>{e.lastName} {e.firstName}</option>)}</select>
            <select name="kind" required defaultValue="BONUS" className={SELECT_CLASS} aria-label="Type"><option value="BONUS">Prime</option><option value="EXPENSE">Frais</option></select>
            <Input name="amount" required inputMode="decimal" maxLength={30} placeholder="Montant (€)" aria-label="Montant en euros" />
            <Input name="label" required minLength={2} maxLength={120} placeholder="Libellé" aria-label="Libellé" />
            <div className="sm:col-span-4"><Button type="submit" variant="outline">Ajouter</Button></div>
          </FormulaireRetour>
        )}
      </CardContent></Card>

      {open && (
        <Card><CardContent className="p-4">
          <FormulaireRetour action={closePeriodAction} className="flex flex-wrap items-center gap-2">
            <input type="hidden" name="periodId" value={v.period.id} />
            <label className="flex items-center gap-1 text-xs"><input type="checkbox" name="confirm" value="oui" required /> Clôturer : les variables seront figées et la période ne sera plus modifiable</label>
            <Button type="submit" disabled={blocking > 0}>Clôturer la période</Button>
            {blocking > 0 && <span className="text-xs text-red-700">Résolvez d&apos;abord les contrôles bloquants.</span>}
          </FormulaireRetour>
        </CardContent></Card>
      )}
    </div>
    </ZoneRetour>
  )
}
