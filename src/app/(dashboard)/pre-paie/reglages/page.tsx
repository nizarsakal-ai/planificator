// Heures RH, lot 4 : réglages de l'export pour le logiciel de paie — codes des rubriques et matricules des salariés.
// Accès : pré-paie (société pilote, ADMIN/SUPER_ADMIN) ET drapeau HR_PAYROLL_ENABLED ; sinon 404.
import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { prisma } from "@/lib/prisma"
import { prepayPageAccess } from "@/lib/payroll-prep/access"
import { isHrPayrollEnabled } from "@/lib/hr-hours/hr-payroll-feature-flag"
import { PAYROLL_ELEMENTS, elementLabel } from "@/lib/payroll-prep/payroll-detail.core"
import { COMPLEMENTARY_CAPS, COMPLEMENTARY_CAP_LABEL, LEGAL_ANNUAL_QUOTA_HOURS, MAX_ANNUAL_QUOTA_HOURS, MAX_CONVENTION_RATE_PCT, MIN_ANNUAL_QUOTA_HOURS, MIN_CONVENTION_RATE_PCT, NIGHT_END_CHOICES, NIGHT_START_CHOICES, holidayRetained, hourLabel, nightWindow, rulesSentence, timeRulesSentence } from "@/lib/hr-hours/hours-rules.core"
import { PUBLIC_HOLIDAY_NAMES } from "@/lib/hr-hours/leave.core"
import { getHoursRules } from "@/lib/hr-hours/hours-rules.service"
import { getExportSettings } from "@/lib/payroll-prep/payroll-detail.service"
import { saveExportCodesAction, saveHoursRulesAction, savePayrollNumbersAction } from "@/lib/actions/hr-payroll.actions"
import { AdminOnlyNotice } from "@/components/stock/AdminOnlyNotice"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { SELECT_CLASS, StockFlash } from "@/components/stock/StockFlash"
import { FormulaireRetour, MessageRetour, ZoneRetour } from "@/components/crm/RetourFormulaire"

export const metadata: Metadata = { title: "Réglages de l'export de paie" }
const CODE_PATTERN = "[A-Za-z0-9_.\\-]{1,20}"

export default async function PayrollExportSettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!isHrPayrollEnabled()) notFound()
  const ctx = await prepayPageAccess()
  if (!ctx) return <AdminOnlyNotice />
  const sp = await searchParams
  const [v, rules] = await Promise.all([getExportSettings(prisma, ctx.companyId), getHoursRules(prisma, ctx.companyId)])
  const withNumber = v.employees.filter((e) => e.payrollNumber).length
  return (
    <ZoneRetour rendu={Date.now()}>
    <div className="space-y-4">
      <div>
        <a href="/pre-paie" className="text-xs text-pf-primary-ink underline">← Pré-paie</a>
        <h1 className="text-2xl font-bold text-slate-900">Réglages de l&apos;export de paie</h1>
        <p className="text-sm text-slate-500">
          L&apos;export pour le logiciel de paie écrit une ligne par salarié et par élément : matricule, code, valeur, début et fin du mois.
          Les codes et les matricules sont ceux de votre dossier de paie : demandez-les à votre cabinet comptable. Un élément sans code ou un salarié sans matricule n&apos;est pas exporté.
        </p>
      </div>
      <MessageRetour><StockFlash params={sp} /></MessageRetour>

      {/* Lot 23 : règles de la convention collective appliquées au rapport d'heures et à la pré-paie. */}
      <Card><CardContent className="space-y-3 p-4">
        <h2 className="text-sm font-semibold text-slate-900">Règles de votre convention collective</h2>
        <p className="text-sm text-slate-500">
          Sans réglage, Planificator applique le Code du travail. Si votre convention collective ou un accord d&apos;entreprise prévoit autre chose, indiquez-le ici.
          Vérifiez les valeurs avec votre cabinet comptable : elles ne sont pas contrôlées contre le texte de la convention.
        </p>
        <p className="text-sm text-slate-700">{rulesSentence(rules)} {timeRulesSentence(rules, PUBLIC_HOLIDAY_NAMES)}</p>
        <FormulaireRetour action={saveHoursRulesAction} className="space-y-3">
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
            <label className="grid min-w-0 grid-cols-1 gap-1 text-sm font-medium text-slate-700">Plafond des heures complémentaires
              <select name="complementaryCap" defaultValue={rules.complementaryCap} className={SELECT_CLASS}>
                {COMPLEMENTARY_CAPS.map((c) => <option key={c} value={c}>{COMPLEMENTARY_CAP_LABEL[c]}</option>)}
              </select>
            </label>
            <label className="grid min-w-0 grid-cols-1 gap-1 text-sm font-medium text-slate-700">Taux unique des heures complémentaires (%)
              <Input name="complementaryRatePct" type="number" inputMode="numeric" min={MIN_CONVENTION_RATE_PCT} max={MAX_CONVENTION_RATE_PCT} step={1} defaultValue={rules.complementaryRatePct ?? ""} placeholder="Vide : 10 % puis 25 %" />
            </label>
            <label className="grid min-w-0 grid-cols-1 gap-1 text-sm font-medium text-slate-700">Taux unique des heures supplémentaires (%)
              <Input name="overtimeRatePct" type="number" inputMode="numeric" min={MIN_CONVENTION_RATE_PCT} max={MAX_CONVENTION_RATE_PCT} step={1} defaultValue={rules.overtimeRatePct ?? ""} placeholder="Vide : 25 % puis 50 %" />
            </label>
            {/* Lot 53 : contingent annuel d'heures supplémentaires de la convention. */}
            <label className="grid min-w-0 grid-cols-1 gap-1 text-sm font-medium text-slate-700">Contingent annuel d&apos;heures supplémentaires (h)
              <Input name="annualOvertimeQuotaHours" type="number" inputMode="numeric" min={MIN_ANNUAL_QUOTA_HOURS} max={MAX_ANNUAL_QUOTA_HOURS} step={1} defaultValue={rules.annualOvertimeQuotaHours ?? ""} placeholder={`Vide : ${LEGAL_ANNUAL_QUOTA_HOURS} h (règle légale)`} />
            </label>
          </div>
          {/* Lot 24 : plage des heures de nuit et jours fériés retenus. */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <label className="grid min-w-0 grid-cols-1 gap-1 text-sm font-medium text-slate-700">Heures de nuit : début
              <select name="nightStartMinute" defaultValue={String(nightWindow(rules).startMinute)} className={SELECT_CLASS}>
                {NIGHT_START_CHOICES.map((m) => <option key={m} value={m}>{hourLabel(m)}{m === 21 * 60 ? " (règle légale)" : ""}</option>)}
              </select>
            </label>
            <label className="grid min-w-0 grid-cols-1 gap-1 text-sm font-medium text-slate-700">Heures de nuit : fin
              <select name="nightEndMinute" defaultValue={String(nightWindow(rules).endMinute)} className={SELECT_CLASS}>
                {NIGHT_END_CHOICES.map((m) => <option key={m} value={m}>{hourLabel(m)}{m === 6 * 60 ? " (règle légale)" : ""}</option>)}
              </select>
            </label>
          </div>
          <fieldset className="space-y-1">
            <legend className="text-sm font-medium text-slate-700">Jours fériés comptés dans les heures « jour férié »</legend>
            <input type="hidden" name="holidaysShown" value="1" />
            <div className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-3 lg:grid-cols-4">
              {PUBLIC_HOLIDAY_NAMES.map((name, i) => (
                <label key={name} className="flex items-center gap-2 text-sm text-slate-700">
                  <input type="checkbox" name="holiday" value={i} defaultChecked={holidayRetained(rules, i)} className="h-4 w-4" />{name}
                </label>
              ))}
            </div>
          </fieldset>
          <p className="text-xs text-slate-500">
            Taux unique : de {MIN_CONVENTION_RATE_PCT} à {MAX_CONVENTION_RATE_PCT} %, appliqué à chaque heure ; toutes les heures passent alors sur le premier élément de l&apos;export.
            Contingent annuel : de {MIN_ANNUAL_QUOTA_HOURS} à {MAX_ANNUAL_QUOTA_HOURS} h si votre convention fixe un autre chiffre que {LEGAL_ANNUAL_QUOTA_HOURS} h ; il sert aux repères « Année » et au repos dû au-delà.
            Heures de nuit : indiquez la plage que votre convention majore (par exemple de minuit à 6 h). Jours fériés : décochez ceux que votre convention ne majore pas ; les 11 cochés = règle par défaut.
            Les périodes de pré-paie déjà clôturées ne changent pas.
          </p>
          <Button type="submit">Enregistrer les règles</Button>
        </FormulaireRetour>
      </CardContent></Card>

      <Card><CardContent className="space-y-3 p-4">
        <h2 className="text-sm font-semibold text-slate-900">Codes des éléments</h2>
        <FormulaireRetour action={saveExportCodesAction} className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {PAYROLL_ELEMENTS.map((e) => (
              <label key={e} className="grid min-w-0 grid-cols-1 gap-1 text-sm font-medium text-slate-700">{elementLabel(e, rules)}
                <Input name={`code_${e}`} defaultValue={v.codes[e] ?? ""} maxLength={20} pattern={CODE_PATTERN} placeholder="Code du cabinet" autoComplete="off" />
              </label>
            ))}
          </div>
          <p className="text-xs text-slate-500">20 caractères au plus : lettres, chiffres, point, tiret ou tiret bas. Laissez vide pour ne pas exporter un élément.</p>
          <Button type="submit">Enregistrer les codes</Button>
        </FormulaireRetour>
      </CardContent></Card>

      <Card><CardContent className="space-y-3 p-4">
        <h2 className="text-sm font-semibold text-slate-900">Matricules des salariés ({withNumber} sur {v.employees.length})</h2>
        {v.employees.length === 0 ? <p className="text-sm text-slate-400">Aucun salarié actif.</p> : (
          <FormulaireRetour action={savePayrollNumbersAction} className="space-y-3">
            <div className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
              {v.employees.map((e) => (
                <label key={e.id} className="grid min-w-0 grid-cols-[1fr_8rem] items-center gap-2 text-sm text-slate-700"><span className="truncate" title={e.label}>{e.label}</span>
                  <Input name={`number_${e.id}`} defaultValue={e.payrollNumber} maxLength={20} pattern={CODE_PATTERN} placeholder="Matricule" autoComplete="off" aria-label={`Matricule de ${e.label}`} />
                </label>
              ))}
            </div>
            <p className="text-xs text-slate-500">Liste limitée aux 500 premiers salariés actifs par ordre alphabétique. Deux salariés ne peuvent pas avoir le même matricule.</p>
            <Button type="submit">Enregistrer les matricules</Button>
          </FormulaireRetour>
        )}
      </CardContent></Card>
    </div>
    </ZoneRetour>
  )
}
