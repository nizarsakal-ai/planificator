// Heures RH, lot 9 : « Mes acomptes » — le salarié connecté demande une avance sur son salaire et suit la réponse.
// Drapeaux HR_HOURS_ENABLED et HR_PAYROLL_ENABLED ; la fiche est celle de la session, jamais lue de l'adresse.
// L'application ne verse rien : la demande part chez le responsable, qui l'accorde ou la refuse.
import type { Metadata } from "next"
import { PageBanner } from "@/components/layout/PageBanner"
import { prisma } from "@/lib/prisma"
import { serverNow } from "@/lib/billing/clock"
import { parisToday } from "@/lib/equipment/equipment.core"
import { hrSelfPayrollPageAccess } from "@/lib/hr-hours/access"
import { listMyAdvances } from "@/lib/payroll-prep/payroll-detail.service"
import { ADVANCE_STATUS_LABEL, MAX_PENDING_SELF_ADVANCES, selfAdvanceMonths } from "@/lib/payroll-prep/payroll-detail.core"
import { eurosPlain, periodLabel } from "@/lib/payroll-prep/prepay.core"
import { cancelMyAdvanceAction, requestMyAdvanceAction } from "@/lib/actions/hr-payroll.actions"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { SELECT_CLASS, StockFlash } from "@/components/stock/StockFlash"
import { FormulaireRetour, MessageRetour, ZoneRetour } from "@/components/crm/RetourFormulaire"

export const metadata: Metadata = { title: "Mes acomptes" }
const LABEL = "grid min-w-0 grid-cols-1 gap-1 text-sm font-medium text-slate-700"
const BADGE = { PENDING: "bg-amber-100 text-amber-800", APPROVED: "bg-emerald-100 text-emerald-800", REJECTED: "bg-slate-100 text-slate-600" } as const
const SUBTITLE = "Demander une avance sur votre salaire et suivre la réponse"
const monthName = (value: string) => periodLabel(Number(value.slice(0, 4)), Number(value.slice(5, 7)))

export default async function MyAdvancesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const self = await hrSelfPayrollPageAccess()
  const params = await searchParams
  if (!self) {
    return (
      <div className="space-y-4">
        <PageBanner theme="planning" title="Mes acomptes" subtitle={SUBTITLE} />
        <Card><CardContent className="p-6 text-center text-sm text-slate-500">Votre compte n&apos;a pas de fiche salarié active dans cette entreprise : il n&apos;y a pas d&apos;acompte à demander.</CardContent></Card>
      </div>
    )
  }
  const rows = await listMyAdvances(prisma, self)
  const months = selfAdvanceMonths(parisToday(serverNow()))
  const pending = rows.filter((r) => r.status === "PENDING").length
  const full = pending >= MAX_PENDING_SELF_ADVANCES
  return (
    <ZoneRetour rendu={Date.now()}>
    <div className="space-y-4">
      <PageBanner theme="planning" title="Mes acomptes" subtitle={SUBTITLE} />
      <MessageRetour><StockFlash params={params} /></MessageRetour>
      <p className="text-sm text-slate-500">
        Un acompte est une avance sur le salaire du mois : s&apos;il est accordé, son montant est retenu sur votre paie de ce mois-là.
        Votre responsable reçoit la demande et vous répond ici. Le versement est fait par l&apos;entreprise, en dehors de l&apos;application.
      </p>

      <Card><CardContent className="p-4">
        <h2 className="mb-3 text-sm font-semibold text-slate-900">Nouvelle demande</h2>
        {full ? (
          <p className="text-sm text-slate-600">Vous avez déjà {MAX_PENDING_SELF_ADVANCES} demandes en attente. Attendez une réponse ou retirez-en une pour en faire une autre.</p>
        ) : (
          <FormulaireRetour action={requestMyAdvanceAction} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_2fr_auto] lg:items-end">
            <label className={LABEL}>Mois de paie
              <select name="month" required defaultValue={months[0]} className={`${SELECT_CLASS} capitalize`}>{months.map((m) => <option key={m} value={m}>{monthName(m)}</option>)}</select>
            </label>
            <label className={LABEL}>Montant (€)<Input name="amount" required inputMode="decimal" maxLength={30} placeholder="300,00" /></label>
            <label className={LABEL}>Motif (facultatif)<Input name="note" maxLength={200} placeholder="Quelques mots pour votre responsable" /></label>
            <Button type="submit">Envoyer la demande</Button>
          </FormulaireRetour>
        )}
      </CardContent></Card>

      <Card><CardContent className="space-y-3 p-4">
        <h2 className="text-sm font-semibold text-slate-900">Mes demandes</h2>
        {rows.length === 0 ? <p className="text-sm text-slate-400">Aucune demande pour l&apos;instant.</p> : (
          <ul className="divide-y">
            {rows.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-900"><span className="tabular-nums">{eurosPlain(r.amountCents)} €</span> <span className="font-normal text-slate-600">sur la paie de {periodLabel(r.year, r.month)}</span></p>
                  {r.note && <p className="break-words text-sm text-slate-500">{r.note}</p>}
                </div>
                <div className="flex items-center gap-2">
                  <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${BADGE[r.status]}`}>{ADVANCE_STATUS_LABEL[r.status]}</span>
                  {r.cancellable && (
                    <FormulaireRetour action={cancelMyAdvanceAction}><input type="hidden" name="advanceId" value={r.id} /><Button type="submit" size="sm" variant="outline" aria-label={`Retirer la demande de ${eurosPlain(r.amountCents)} euros`}>Retirer</Button></FormulaireRetour>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent></Card>
    </div>
    </ZoneRetour>
  )
}
