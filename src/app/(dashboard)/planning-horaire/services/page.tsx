// Heures RH, lot 10 : services de l'entreprise (comptabilité, atelier, bureau d'études…). Un salarié appartient à un
// service au plus. Les équipes et les chantiers restent où ils sont. Drapeau HR_HOURS_ENABLED + ADMIN/SUPER_ADMIN.
import type { Metadata } from "next"
import { PageBanner } from "@/components/layout/PageBanner"
import { prisma } from "@/lib/prisma"
import { hrHoursPageAccess } from "@/lib/hr-hours/access"
import { getDepartmentsView } from "@/lib/hr-hours/staff.service"
import { assignDepartmentAction, createDepartmentAction, deleteDepartmentAction, renameDepartmentAction } from "@/lib/actions/hr-staff.actions"
import { AdminOnlyNotice } from "@/components/stock/AdminOnlyNotice"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { SELECT_CLASS, StockFlash } from "@/components/stock/StockFlash"
import { FormulaireRetour, MessageRetour, ZoneRetour } from "@/components/crm/RetourFormulaire"
import { HrHoursTabs } from "@/components/hr-hours/HrHoursTabs"

export const metadata: Metadata = { title: "Services" }
const LABEL = "grid min-w-0 grid-cols-1 gap-1 text-sm font-medium text-slate-700"

export default async function HrDepartmentsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await hrHoursPageAccess()
  if (!ctx) return <AdminOnlyNotice />
  const params = await searchParams
  const { departments, employees } = await getDepartmentsView(prisma, ctx.companyId)
  const without = employees.filter((e) => !e.departmentId).length
  return (
    <ZoneRetour rendu={Date.now()}>
    <div className="space-y-4">
      <div className="space-y-3">
        <PageBanner theme="planning" title="Planning horaire" subtitle="Les créneaux de chaque salarié, heure par heure" />
        <HrHoursTabs active="services" />
      </div>
      <MessageRetour><StockFlash params={params} /></MessageRetour>
      <p className="text-sm text-slate-500">Un service regroupe les salariés d&apos;un même métier ou d&apos;un même bureau. Chaque salarié appartient à un service au plus ; les équipes de chantier se règlent toujours dans <a href="/equipes" className="text-pf-primary-ink underline">Équipes</a>.</p>

      <Card><CardContent className="p-4">
        <h2 className="mb-3 text-sm font-semibold text-slate-900">Nouveau service</h2>
        <FormulaireRetour action={createDepartmentAction} className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
          <label className={LABEL}>Nom du service<Input name="name" required maxLength={60} placeholder="Atelier, Comptabilité, Bureau d'études…" /></label>
          <Button type="submit">Créer le service</Button>
        </FormulaireRetour>
      </CardContent></Card>

      <Card><CardContent className="space-y-3 p-4">
        <h2 className="text-sm font-semibold text-slate-900">Services ({departments.length})</h2>
        {departments.length === 0 ? <p className="text-sm text-slate-400">Aucun service pour l&apos;instant.</p> : (
          <ul className="divide-y">
            {departments.map((d) => (
              <li key={d.id} className="space-y-2 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="min-w-0 break-words text-sm font-medium text-slate-900">{d.name}</p>
                  <span className="text-sm tabular-nums text-slate-600">{d.members} salarié{d.members > 1 ? "s" : ""}</span>
                </div>
                {d.members > 0 && <p className="text-sm text-slate-600">{employees.filter((e) => e.departmentId === d.id).map((e) => `${e.firstName} ${e.lastName}`).join(", ")}</p>}
                <details>
                  <summary className="cursor-pointer text-xs font-medium text-pf-primary-ink underline">Renommer ou supprimer</summary>
                  <FormulaireRetour action={renameDepartmentAction} className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
                    <input type="hidden" name="departmentId" value={d.id} />
                    <label className={LABEL}>Nouveau nom<Input name="name" required maxLength={60} defaultValue={d.name} /></label>
                    <Button type="submit" variant="outline">Renommer</Button>
                  </FormulaireRetour>
                  <FormulaireRetour action={deleteDepartmentAction} className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                    <input type="hidden" name="departmentId" value={d.id} />
                    <label className="flex items-center gap-1.5 text-xs text-slate-600"><input type="checkbox" name="confirm" value="oui" required /> Supprimer ce service (ses salariés restent, sans service)</label>
                    <Button type="submit" size="sm" variant="outline">Supprimer</Button>
                  </FormulaireRetour>
                </details>
              </li>
            ))}
          </ul>
        )}
      </CardContent></Card>

      <Card><CardContent className="space-y-3 p-4">
        <h2 className="text-sm font-semibold text-slate-900">Service de chaque salarié{without > 0 ? ` (${without} sans service)` : ""}</h2>
        {employees.length === 0 ? <p className="text-sm text-slate-400">Aucun salarié actif.</p> : departments.length === 0 ? <p className="text-sm text-slate-400">Créez d&apos;abord un service pour y ranger vos salariés.</p> : (
          <ul className="divide-y">
            {employees.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-slate-900">{e.lastName} {e.firstName}</p>
                  {e.jobTitle && <p className="truncate text-xs text-slate-500">{e.jobTitle}</p>}
                </div>
                <FormulaireRetour action={assignDepartmentAction} className="flex items-center gap-2">
                  <input type="hidden" name="employeeId" value={e.id} />
                  <select name="departmentId" defaultValue={e.departmentId ?? ""} aria-label={`Service de ${e.firstName} ${e.lastName}`} className={`${SELECT_CLASS} w-48`}>
                    <option value="">Sans service</option>
                    {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                  </select>
                  <Button type="submit" size="sm" variant="outline">Enregistrer</Button>
                </FormulaireRetour>
              </li>
            ))}
          </ul>
        )}
      </CardContent></Card>
    </div>
    </ZoneRetour>
  )
}
