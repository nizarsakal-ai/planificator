// Heures RH, lot 3 : tablettes de pointage et codes personnels. Drapeaux HR_HOURS_ENABLED et HR_ATTENDANCE_ENABLED +
// ADMIN/SUPER_ADMIN. Aucun jeton ni code n'est jamais affiché : le jeton part dans un cookie de l'appareil enregistré.
import type { Metadata } from "next"
import { PageBanner } from "@/components/layout/PageBanner"
import { prisma } from "@/lib/prisma"
import { hrAttendancePageAccess } from "@/lib/hr-hours/access"
import { getKioskAdminView } from "@/lib/hr-hours/attendance.service"
import { clearKioskPinAction, registerKioskAction, revokeKioskAction, setKioskPinAction } from "@/lib/actions/hr-attendance.actions"
import { serverNow } from "@/lib/billing/clock"
import { AdminOnlyNotice } from "@/components/stock/AdminOnlyNotice"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { SELECT_CLASS, StockFlash } from "@/components/stock/StockFlash"
import { FormulaireRetour, MessageRetour, ZoneRetour } from "@/components/crm/RetourFormulaire"
import { HrHoursTabs } from "@/components/hr-hours/HrHoursTabs"

export const metadata: Metadata = { title: "Tablettes de pointage" }

const LABEL = "grid min-w-0 grid-cols-1 gap-1 text-sm font-medium text-slate-700"
const stamp = new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" })

export default async function HrKiosksPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await hrAttendancePageAccess()
  if (!ctx) return <AdminOnlyNotice />
  const params = await searchParams
  const v = await getKioskAdminView(prisma, ctx.companyId, serverNow())
  const withPin = v.employees.filter((e) => e.hasPin).length
  return (
    <ZoneRetour rendu={Date.now()}>
    <div className="space-y-4">
      <div className="space-y-3">
        <PageBanner theme="planning" title="Planning horaire" subtitle="Les créneaux de chaque salarié, heure par heure" />
        <HrHoursTabs active="tablettes" />
      </div>
      <MessageRetour><StockFlash params={params} /></MessageRetour>
      <p className="text-sm text-slate-500">
        Une tablette posée à l&apos;entrée : chaque salarié choisit son prénom, tape son code personnel, et son arrivée ou son départ est enregistré.
        Aucune position n&apos;est relevée sur tablette.
      </p>

      <Card><CardContent className="p-4">
        <h2 className="mb-1 text-sm font-semibold text-slate-900">Enregistrer cet appareil</h2>
        <ol className="mb-3 list-decimal space-y-0.5 pl-5 text-xs text-slate-500">
          <li>Ouvrez cette page <strong>sur la tablette elle-même</strong>, connecté avec votre compte.</li>
          <li>Donnez-lui un nom, puis enregistrez.</li>
          <li>Déconnectez-vous, puis ouvrez la page <a href="/tablette" className="text-pf-primary-ink underline">/tablette</a> et laissez-la affichée.</li>
        </ol>
        <FormulaireRetour action={registerKioskAction} className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
          <label className={LABEL}>Nom de la tablette<Input name="name" required maxLength={80} placeholder="Entrée de l'atelier" /></label>
          <Button type="submit">Enregistrer cet appareil</Button>
        </FormulaireRetour>
      </CardContent></Card>

      <Card><CardContent className="relative overflow-x-auto p-0">
        <table className="w-full min-w-[640px] text-sm">
          <caption className="px-3 py-2 text-left text-sm font-semibold text-slate-900">Tablettes</caption>
          <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
            <tr><th scope="col" className="px-3 py-2">Nom</th><th scope="col" className="px-3 py-2">Enregistrée le</th><th scope="col" className="px-3 py-2">Dernière utilisation</th><th scope="col" className="px-3 py-2">État</th><th scope="col" className="px-3 py-2"><span className="sr-only">Action</span></th></tr>
          </thead>
          <tbody>
            {v.kiosks.length === 0 && <tr><td colSpan={5} className="px-3 py-8 text-center text-slate-400">Aucune tablette enregistrée pour le moment.</td></tr>}
            {v.kiosks.map((k) => (
              <tr key={k.id} className="border-t">
                <td className="max-w-56 truncate px-3 py-2 font-medium text-slate-900">{k.name}</td>
                <td className="whitespace-nowrap px-3 py-2 text-slate-600">{stamp.format(k.createdAt)}</td>
                <td className="whitespace-nowrap px-3 py-2 text-slate-600">{k.lastSeenAt ? stamp.format(k.lastSeenAt) : "Jamais"}</td>
                <td className="px-3 py-2"><span className={`rounded-full px-2 py-0.5 text-xs font-medium ${k.revokedAt ? "bg-slate-100 text-slate-600" : "bg-green-50 text-green-700"}`}>{k.revokedAt ? "Retirée" : "Active"}</span></td>
                <td className="px-3 py-2 text-right">
                  {!k.revokedAt && (
                    <FormulaireRetour action={revokeKioskAction}>
                      <input type="hidden" name="kioskId" value={k.id} />
                      <Button type="submit" variant="outline">Retirer</Button>
                    </FormulaireRetour>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </CardContent></Card>

      <Card><CardContent className="p-4">
        <h2 className="mb-1 text-sm font-semibold text-slate-900">Codes personnels</h2>
        <p className="mb-3 text-xs text-slate-500">
          {withPin} salarié{withPin > 1 ? "s" : ""} sur {v.employees.length} {withPin > 1 ? "ont" : "a"} un code. Seuls ceux qui ont un code apparaissent sur la tablette.
          Le code (4 à 6 chiffres) n&apos;est jamais réaffiché : en cas d&apos;oubli, donnez-en un nouveau. Cinq essais faux bloquent le code 15 minutes.
        </p>
        <FormulaireRetour action={setKioskPinAction} className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_10rem_auto] sm:items-end">
          <label className={LABEL}>Salarié
            <select name="employeeId" required defaultValue="" className={SELECT_CLASS}>
              <option value="" disabled>Choisir…</option>
              {v.employees.map((e) => <option key={e.id} value={e.id}>{e.lastName} {e.firstName}{e.hasPin ? " (a déjà un code)" : ""}</option>)}
            </select>
          </label>
          <label className={LABEL}>Code<Input name="pin" required inputMode="numeric" pattern="[0-9]{4,6}" minLength={4} maxLength={6} autoComplete="off" /></label>
          <Button type="submit">Enregistrer le code</Button>
        </FormulaireRetour>
        {withPin > 0 && (
          <ul className="mt-4 divide-y divide-slate-100 rounded-md border border-slate-100 text-sm">
            {v.employees.filter((e) => e.hasPin).map((e) => (
              <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <span className="min-w-0 truncate font-medium text-slate-900">{e.lastName} {e.firstName}{e.locked && <span className="ml-2 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800">Bloqué</span>}</span>
                <FormulaireRetour action={clearKioskPinAction}>
                  <input type="hidden" name="employeeId" value={e.id} />
                  <Button type="submit" variant="outline">Retirer le code</Button>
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
