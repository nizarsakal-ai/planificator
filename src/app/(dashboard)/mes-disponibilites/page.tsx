// Heures RH, lot 5 : « Mes disponibilités » — le salarié connecté déclare les plages de la semaine où il accepte de
// travailler. Drapeaux HR_HOURS_ENABLED et HR_COMFORT_ENABLED ; la fiche est celle de la session, jamais lue de l'adresse.
import type { Metadata } from "next"
import { PageBanner } from "@/components/layout/PageBanner"
import { prisma } from "@/lib/prisma"
import { hrSelfPageAccess } from "@/lib/hr-hours/access"
import { listMyAvailability } from "@/lib/hr-hours/comfort.service"
import { addMyAvailabilityAction, deleteMyAvailabilityAction } from "@/lib/actions/hr-comfort.actions"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { SELECT_CLASS, StockFlash } from "@/components/stock/StockFlash"
import { FormulaireRetour, MessageRetour, ZoneRetour } from "@/components/crm/RetourFormulaire"
import { AvailabilityGrid, SlotFields } from "@/components/hr-hours/AvailabilityGrid"

export const metadata: Metadata = { title: "Mes disponibilités" }
const LABEL = "grid min-w-0 grid-cols-1 gap-1 text-sm font-medium text-slate-700"

export default async function MyAvailabilityPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const self = await hrSelfPageAccess()
  const params = await searchParams
  if (!self) {
    return (
      <div className="space-y-4">
        <PageBanner theme="planning" title="Mes disponibilités" subtitle="Les plages de la semaine où vous pouvez travailler" />
        <Card><CardContent className="p-6 text-center text-sm text-slate-500">Votre compte n&apos;a pas de fiche salarié active dans cette entreprise : il n&apos;y a pas de disponibilité à déclarer.</CardContent></Card>
      </div>
    )
  }
  const slots = await listMyAvailability(prisma, self.companyId, self.employeeId)
  return (
    <ZoneRetour rendu={Date.now()}>
    <div className="space-y-4">
      <PageBanner theme="planning" title="Mes disponibilités" subtitle="Les plages de la semaine où vous pouvez travailler" />
      <MessageRetour><StockFlash params={params} /></MessageRetour>
      <p className="text-sm text-slate-500">
        Indiquez les plages où vous acceptez de travailler, semaine après semaine. Votre responsable s&apos;en sert pour proposer un remplacement ; ce n&apos;est pas un planning, et vous pouvez les modifier à tout moment.
      </p>
      <Card><CardContent className="p-4">
        <h2 className="mb-3 text-sm font-semibold text-slate-900">Ajouter une plage</h2>
        <FormulaireRetour action={addMyAvailabilityAction} className="grid grid-cols-1 gap-3 sm:grid-cols-3 lg:grid-cols-[1fr_1fr_1fr_auto] lg:items-end">
          <SlotFields labelClass={LABEL} selectClass={SELECT_CLASS} />
          <Button type="submit">Ajouter</Button>
        </FormulaireRetour>
      </CardContent></Card>
      <Card><CardContent className="space-y-3 p-4">
        <h2 className="text-sm font-semibold text-slate-900">Mes plages</h2>
        <AvailabilityGrid slots={slots} deleteAction={deleteMyAvailabilityAction} who="moi" />
      </CardContent></Card>
    </div>
    </ZoneRetour>
  )
}
