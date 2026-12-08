// Heures RH, lot 5 : disponibilités déclarées. Drapeaux HR_HOURS_ENABLED et HR_COMFORT_ENABLED + ADMIN/SUPER_ADMIN.
// Une disponibilité est une plage de la semaine pendant laquelle le salarié accepte de travailler. Le salarié les déclare
// depuis « Mes disponibilités » ; le responsable peut les saisir ou les corriger ici. Elles servent à suggérer un remplaçant.
import type { Metadata } from "next"
import { PageBanner } from "@/components/layout/PageBanner"
import { prisma } from "@/lib/prisma"
import { hrComfortPageAccess } from "@/lib/hr-hours/access"
import { listAvailabilityView } from "@/lib/hr-hours/comfort.service"
import { addAvailabilityAction, deleteAvailabilityAction } from "@/lib/actions/hr-comfort.actions"
import { AdminOnlyNotice } from "@/components/stock/AdminOnlyNotice"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { SELECT_CLASS, StockFlash } from "@/components/stock/StockFlash"
import { FormulaireRetour, MessageRetour, ZoneRetour } from "@/components/crm/RetourFormulaire"
import { HrHoursTabs } from "@/components/hr-hours/HrHoursTabs"
import { AvailabilityGrid, SlotFields } from "@/components/hr-hours/AvailabilityGrid"

export const metadata: Metadata = { title: "Disponibilités" }
const LABEL = "grid min-w-0 grid-cols-1 gap-1 text-sm font-medium text-slate-700"

export default async function HrAvailabilityPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await hrComfortPageAccess()
  if (!ctx) return <AdminOnlyNotice />
  const params = await searchParams
  const v = await listAvailabilityView(prisma, ctx.companyId)
  const declared = v.employees.filter((e) => v.slots.some((s) => s.employeeId === e.id))
  return (
    <ZoneRetour rendu={Date.now()}>
    <div className="space-y-4">
      <div className="space-y-3">
        <PageBanner theme="planning" title="Planning horaire" subtitle="Les créneaux de chaque salarié, heure par heure" />
        <HrHoursTabs active="disponibilites" />
      </div>
      <MessageRetour><StockFlash params={params} /></MessageRetour>
      <p className="text-sm text-slate-500">
        Une disponibilité est une plage de la semaine où le salarié accepte de travailler. Chaque salarié peut déclarer les siennes depuis son espace (« Mon planning » → « Mes disponibilités »).
        Elles servent à suggérer un remplaçant ; elles n&apos;empêchent jamais de poser un créneau.
      </p>

      <Card><CardContent className="p-4">
        <h2 className="mb-3 text-sm font-semibold text-slate-900">Ajouter une plage</h2>
        {v.employees.length === 0 ? <p className="text-sm text-slate-400">Aucun salarié actif.</p> : (
          <FormulaireRetour action={addAvailabilityAction} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1fr_auto] lg:items-end">
            <label className={LABEL}>Salarié
              <select name="employeeId" required defaultValue="" className={SELECT_CLASS}><option value="" disabled>Choisir…</option>{v.employees.map((e) => <option key={e.id} value={e.id}>{e.lastName} {e.firstName}</option>)}</select>
            </label>
            <SlotFields labelClass={LABEL} selectClass={SELECT_CLASS} />
            <Button type="submit">Ajouter</Button>
          </FormulaireRetour>
        )}
      </CardContent></Card>

      <Card><CardContent className="space-y-4 p-4">
        <h2 className="text-sm font-semibold text-slate-900">Disponibilités déclarées ({declared.length} salarié{declared.length > 1 ? "s" : ""} sur {v.employees.length})</h2>
        {declared.length === 0 && <p className="py-4 text-center text-sm text-slate-400">Personne n&apos;a encore déclaré de disponibilité.</p>}
        {declared.map((e) => (
          <section key={e.id} className="space-y-2 border-t border-slate-100 pt-3 first:border-t-0 first:pt-0">
            <h3 className="break-words text-sm font-medium text-slate-900">{e.lastName} {e.firstName}{e.jobTitle ? <span className="font-normal text-slate-500"> · {e.jobTitle}</span> : null}</h3>
            <AvailabilityGrid slots={v.slots.filter((s) => s.employeeId === e.id)} deleteAction={deleteAvailabilityAction} who={`${e.firstName} ${e.lastName}`} />
          </section>
        ))}
      </CardContent></Card>
    </div>
    </ZoneRetour>
  )
}
