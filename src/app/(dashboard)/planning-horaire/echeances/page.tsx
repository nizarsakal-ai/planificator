// Heures RH, lot 5 : échéances des salariés (titre de séjour, visite médicale, habilitation, permis…). Drapeaux
// HR_HOURS_ENABLED et HR_COMFORT_ENABLED + ADMIN/SUPER_ADMIN. Les administrateurs sont prévenus dans l'application
// 30 jours avant, 7 jours avant, puis le jour même. Lot 11 : une échéance peut suivre une pièce du coffre des documents RH
// du même salarié (seuls son titre et sa période sont lus, jamais le fichier) ; courrier de rappel selon le drapeau.
import type { Metadata } from "next"
import { PageBanner } from "@/components/layout/PageBanner"
import { prisma } from "@/lib/prisma"
import { serverNow } from "@/lib/billing/clock"
import { hrComfortPageAccess } from "@/lib/hr-hours/access"
import { deadlineState, remainingLabel } from "@/lib/hr-hours/comfort.core"
import { listDeadlinesView } from "@/lib/hr-hours/comfort.service"
import { isHrDeadlineEmailEnabled } from "@/lib/hr-hours/hr-deadline-email-feature-flag"
import { createDeadlineAction, deleteDeadlineAction, linkDeadlineDocumentAction, setDeadlineDateAction } from "@/lib/actions/hr-comfort.actions"
import { AdminOnlyNotice } from "@/components/stock/AdminOnlyNotice"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { SELECT_CLASS, StockFlash } from "@/components/stock/StockFlash"
import { FormulaireRetour, MessageRetour, ZoneRetour } from "@/components/crm/RetourFormulaire"
import { HrHoursTabs } from "@/components/hr-hours/HrHoursTabs"

export const metadata: Metadata = { title: "Échéances des salariés" }
const LABEL = "grid min-w-0 grid-cols-1 gap-1 text-sm font-medium text-slate-700"
const BADGE = { EXPIRED: "bg-red-100 text-red-800", SOON: "bg-amber-100 text-amber-800", OK: "bg-slate-100 text-slate-600" } as const
const frDay = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`

export default async function HrDeadlinesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await hrComfortPageAccess()
  if (!ctx) return <AdminOnlyNotice />
  const params = await searchParams
  const v = await listDeadlinesView(prisma, ctx.companyId, serverNow())
  const urgent = v.rows.filter((r) => r.active && r.remaining <= 30).length
  return (
    <ZoneRetour rendu={Date.now()}>
    <div className="space-y-4">
      <div className="space-y-3">
        <PageBanner theme="planning" title="Planning horaire" subtitle="Les créneaux de chaque salarié, heure par heure" />
        <HrHoursTabs active="echeances" />
      </div>
      <MessageRetour><StockFlash params={params} /></MessageRetour>
      <p className="text-sm text-slate-500">
        Notez ici ce qui arrive à échéance pour un salarié : titre de séjour, visite médicale, habilitation, permis, fin de période d&apos;essai…
        Les administrateurs reçoivent une notification dans l&apos;application 30 jours avant, 7 jours avant, puis le jour même{isHrDeadlineEmailEnabled() ? ", doublée d'un e-mail" : ". Aucun e-mail n'est envoyé"}.
        Une échéance peut suivre un document du dossier RH du salarié : choisissez-le dans la colonne « Document ».
      </p>

      <Card><CardContent className="p-4">
        <h2 className="mb-3 text-sm font-semibold text-slate-900">Nouvelle échéance</h2>
        {v.employees.length === 0 ? <p className="text-sm text-slate-400">Aucun salarié actif.</p> : (
          <FormulaireRetour action={createDeadlineAction} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-[2fr_2fr_1fr_2fr_auto] lg:items-end">
            <label className={LABEL}>Salarié
              <select name="employeeId" required defaultValue="" className={SELECT_CLASS}><option value="" disabled>Choisir…</option>{v.employees.map((e) => <option key={e.id} value={e.id}>{e.lastName} {e.firstName}</option>)}</select>
            </label>
            <label className={LABEL}>Ce qui arrive à échéance<Input name="label" required maxLength={120} placeholder="Visite médicale, titre de séjour…" /></label>
            <label className={LABEL}>Date<Input name="dueDate" type="date" required min="2000-01-01" max="2100-12-31" /></label>
            <label className={LABEL}>Remarque (facultative)<Input name="note" maxLength={300} /></label>
            <Button type="submit">Enregistrer</Button>
          </FormulaireRetour>
        )}
      </CardContent></Card>

      <Card><CardContent className="relative overflow-x-auto p-0">
        <table className="w-full min-w-[980px] text-sm">
          <caption className="px-3 py-2 text-left text-sm font-semibold text-slate-900">Échéances ({urgent} à 30 jours ou moins)</caption>
          <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
            <tr><th scope="col" className="px-3 py-2">Salarié</th><th scope="col" className="px-3 py-2">Échéance</th><th scope="col" className="px-3 py-2">Document</th><th scope="col" className="px-3 py-2">Date</th><th scope="col" className="px-3 py-2">Délai</th><th scope="col" className="px-3 py-2">Nouvelle date</th><th scope="col" className="px-3 py-2"><span className="sr-only">Actions</span></th></tr>
          </thead>
          <tbody>
            {v.rows.length === 0 && <tr><td colSpan={7} className="px-3 py-8 text-center text-slate-400">Aucune échéance enregistrée.</td></tr>}
            {v.rows.map((r) => (
              <tr key={r.id} className="border-t align-top">
                <td className="px-3 py-2 font-medium text-slate-900">{r.employee}{!r.active && <span className="block text-xs font-normal text-slate-500">Salarié inactif : pas de rappel</span>}</td>
                <td className="max-w-[18rem] break-words px-3 py-2">{r.label}{r.note && <span className="block text-xs text-slate-500">{r.note}</span>}</td>
                <td className="px-3 py-2">
                  {r.choices.length === 0 && !r.document ? <span className="text-xs text-slate-400">Aucun document dans le dossier RH</span> : (
                    <FormulaireRetour action={linkDeadlineDocumentAction} className="flex items-center gap-2">
                      <input type="hidden" name="deadlineId" value={r.id} />
                      <select name="documentId" defaultValue={r.document?.id ?? ""} aria-label={`Document suivi par « ${r.label} » de ${r.employee}`} className={`${SELECT_CLASS} max-w-[14rem]`}>
                        <option value="">Aucun document</option>
                        {r.document && !r.choices.some((c) => c.id === r.document?.id) && <option value={r.document.id}>{r.document.title} ({r.document.period})</option>}
                        {r.choices.map((c) => <option key={c.id} value={c.id}>{c.title} ({c.period})</option>)}
                      </select>
                      <Button type="submit" size="sm" variant="outline">Relier</Button>
                    </FormulaireRetour>
                  )}
                  {r.document && <a href="/rh/documents" className="mt-1 block text-xs text-pf-primary-ink underline">Ouvrir les documents RH</a>}
                </td>
                <td className="px-3 py-2 tabular-nums">{frDay(r.dueDate)}</td>
                <td className="px-3 py-2"><span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${BADGE[deadlineState(r.remaining)]}`}>{remainingLabel(r.remaining)}</span></td>
                <td className="px-3 py-2">
                  <FormulaireRetour action={setDeadlineDateAction} className="flex items-center gap-2">
                    <input type="hidden" name="deadlineId" value={r.id} />
                    <Input name="dueDate" type="date" required min="2000-01-01" max="2100-12-31" defaultValue={r.dueDate} aria-label={`Nouvelle date pour « ${r.label} » de ${r.employee}`} className="w-40" />
                    <Button type="submit" size="sm" variant="outline">Modifier</Button>
                  </FormulaireRetour>
                </td>
                <td className="px-3 py-2 text-right">
                  <FormulaireRetour action={deleteDeadlineAction}><input type="hidden" name="deadlineId" value={r.id} /><Button type="submit" size="sm" variant="outline" aria-label={`Supprimer l'échéance « ${r.label} » de ${r.employee}`}>Supprimer</Button></FormulaireRetour>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </CardContent></Card>
    </div>
    </ZoneRetour>
  )
}
