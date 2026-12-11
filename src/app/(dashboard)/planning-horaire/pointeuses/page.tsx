// Heures RH, lot 6 : relevés de pointeuse. Drapeaux HR_HOURS_ENABLED, HR_ATTENDANCE_ENABLED et HR_BADGE_READER_ENABLED +
// ADMIN/SUPER_ADMIN. Deux étapes : donner à chaque salarié son numéro de badge, puis importer le fichier que la pointeuse
// exporte. Aucune liaison directe avec l'appareil : rien n'est lu sur le réseau.
import type { Metadata } from "next"
import { PageBanner } from "@/components/layout/PageBanner"
import { prisma } from "@/lib/prisma"
import { hrBadgeReaderPageAccess } from "@/lib/hr-hours/access"
import { listBadges } from "@/lib/hr-hours/badge-reader.service"
import { clearBadgeAction, setBadgeAction } from "@/lib/actions/hr-badge-reader.actions"
import { AdminOnlyNotice } from "@/components/stock/AdminOnlyNotice"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { SELECT_CLASS, StockFlash } from "@/components/stock/StockFlash"
import { FormulaireRetour, MessageRetour, ZoneRetour } from "@/components/crm/RetourFormulaire"
import { HrHoursTabs } from "@/components/hr-hours/HrHoursTabs"
import { DeviceImportForm } from "@/components/hr-hours/DeviceImportForm"

export const metadata: Metadata = { title: "Pointeuses" }
const LABEL = "grid min-w-0 grid-cols-1 gap-1 text-sm font-medium text-slate-700"

export default async function HrBadgeReadersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await hrBadgeReaderPageAccess()
  if (!ctx) return <AdminOnlyNotice />
  const params = await searchParams
  const roster = await listBadges(prisma, ctx.companyId)
  const withBadge = roster.filter((e) => e.badgeCode)
  return (
    <ZoneRetour rendu={Date.now()}>
    <div className="space-y-4">
      <div className="space-y-3">
        <PageBanner theme="planning" title="Planning horaire" subtitle="Les créneaux de chaque salarié, heure par heure" />
        <HrHoursTabs active="pointeuses" />
      </div>
      <MessageRetour><StockFlash params={params} /></MessageRetour>
      <p className="text-sm text-slate-500">
        Si vous avez une pointeuse à badge ou à empreinte, exportez son relevé (clé USB ou logiciel de l&apos;appareil) et importez-le ici :
        les badgeages rejoignent ceux du téléphone et de la tablette dans « Présences ». L&apos;appareil n&apos;est pas relié à Planificator.
      </p>

      <Card><CardContent className="space-y-3 p-4">
        <h2 className="text-sm font-semibold text-slate-900">1. Numéros de badge</h2>
        <p className="text-xs text-slate-500">
          Le numéro est l&apos;identifiant du salarié sur la pointeuse (souvent 1, 2, 3…). {withBadge.length} salarié{withBadge.length > 1 ? "s" : ""} sur {roster.length} {withBadge.length > 1 ? "ont" : "a"} un numéro.
          Les lignes d&apos;un badge inconnu sont ignorées à l&apos;import.
        </p>
        <FormulaireRetour action={setBadgeAction} className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_10rem_auto] sm:items-end">
          <label className={LABEL}>Salarié
            <select name="employeeId" required defaultValue="" className={SELECT_CLASS}>
              <option value="" disabled>Choisir…</option>
              {roster.map((e) => <option key={e.id} value={e.id}>{e.lastName} {e.firstName}{e.badgeCode ? ` (badge ${e.badgeCode})` : ""}</option>)}
            </select>
          </label>
          <label className={LABEL}>Numéro de badge<Input name="badgeCode" required maxLength={24} pattern="[A-Za-z0-9]{1,24}" autoComplete="off" /></label>
          <Button type="submit">Enregistrer</Button>
        </FormulaireRetour>
        {withBadge.length > 0 && (
          <ul className="divide-y divide-slate-100 rounded-md border border-slate-100 text-sm">
            {withBadge.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <span className="min-w-0 break-words font-medium text-slate-900">{e.lastName} {e.firstName}<span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium tabular-nums text-slate-700">Badge {e.badgeCode}</span></span>
                <FormulaireRetour action={clearBadgeAction}>
                  <input type="hidden" name="employeeId" value={e.id} />
                  <Button type="submit" variant="outline">Retirer</Button>
                </FormulaireRetour>
              </li>
            ))}
          </ul>
        )}
      </CardContent></Card>

      <DeviceImportForm />
    </div>
    </ZoneRetour>
  )
}
