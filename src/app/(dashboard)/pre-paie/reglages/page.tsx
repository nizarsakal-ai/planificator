// Heures RH, lot 4 : réglages de l'export pour le logiciel de paie — codes des rubriques et matricules des salariés.
// Accès : pré-paie (société pilote, ADMIN/SUPER_ADMIN) ET drapeau HR_PAYROLL_ENABLED ; sinon 404.
import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { prisma } from "@/lib/prisma"
import { prepayPageAccess } from "@/lib/payroll-prep/access"
import { isHrPayrollEnabled } from "@/lib/hr-hours/hr-payroll-feature-flag"
import { ELEMENT_LABEL, PAYROLL_ELEMENTS } from "@/lib/payroll-prep/payroll-detail.core"
import { getExportSettings } from "@/lib/payroll-prep/payroll-detail.service"
import { saveExportCodesAction, savePayrollNumbersAction } from "@/lib/actions/hr-payroll.actions"
import { AdminOnlyNotice } from "@/components/stock/AdminOnlyNotice"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { StockFlash } from "@/components/stock/StockFlash"
import { FormulaireRetour, MessageRetour, ZoneRetour } from "@/components/crm/RetourFormulaire"

export const metadata: Metadata = { title: "Réglages de l'export de paie" }
const CODE_PATTERN = "[A-Za-z0-9_.\\-]{1,20}"

export default async function PayrollExportSettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!isHrPayrollEnabled()) notFound()
  const ctx = await prepayPageAccess()
  if (!ctx) return <AdminOnlyNotice />
  const sp = await searchParams
  const v = await getExportSettings(prisma, ctx.companyId)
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

      <Card><CardContent className="space-y-3 p-4">
        <h2 className="text-sm font-semibold text-slate-900">Codes des éléments</h2>
        <FormulaireRetour action={saveExportCodesAction} className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {PAYROLL_ELEMENTS.map((e) => (
              <label key={e} className="grid min-w-0 grid-cols-1 gap-1 text-sm font-medium text-slate-700">{ELEMENT_LABEL[e]}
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
