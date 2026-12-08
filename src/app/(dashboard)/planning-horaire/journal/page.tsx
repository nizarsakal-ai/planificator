// Heures RH, lot 8 : journal d'activité du module (lecture seule). Drapeau HR_HOURS_ENABLED + ADMIN/SUPER_ADMIN.
// Qui a fait quoi et quand, sur les créneaux, contrats, congés, présences, acomptes… Les filtres sont dans l'adresse.
import type { Metadata } from "next"
import { PageBanner } from "@/components/layout/PageBanner"
import { prisma } from "@/lib/prisma"
import { hrHoursPageAccess } from "@/lib/hr-hours/access"
import { formatDay } from "@/lib/hr-hours/hr-hours.core"
import { JOURNAL_GROUPS, JOURNAL_GROUP_KEYS, actionLabel, entityLabel, journalHref, parseJournalFilter } from "@/lib/hr-hours/journal.core"
import { listHrJournal } from "@/lib/hr-hours/journal.service"
import { AdminOnlyNotice } from "@/components/stock/AdminOnlyNotice"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { SELECT_CLASS } from "@/components/stock/StockFlash"
import { HrHoursTabs } from "@/components/hr-hours/HrHoursTabs"

export const metadata: Metadata = { title: "Journal d'activité" }

const LABEL = "grid min-w-0 grid-cols-1 gap-1 text-sm font-medium text-slate-700"
const ACTION_STYLE: Record<string, string> = { CREATED: "bg-emerald-100 text-emerald-800", UPDATED: "bg-sky-100 text-sky-800", DELETED: "bg-red-100 text-red-800" }

export default async function HrJournalPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await hrHoursPageAccess()
  if (!ctx) return <AdminOnlyNotice />
  const filter = parseJournalFilter(await searchParams)
  const v = await listHrJournal(prisma, ctx.companyId, filter)
  const when = new Intl.DateTimeFormat("fr-FR", { timeZone: v.timeZone, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })
  const filtered = filter.group !== null || filter.from !== null || filter.to !== null
  return (
    <div className="space-y-4">
      <div className="space-y-3">
        <PageBanner theme="planning" title="Planning horaire" subtitle="Les créneaux de chaque salarié, heure par heure" />
        <HrHoursTabs active="journal" />
      </div>
      <p className="text-sm text-slate-500">Chaque enregistrement fait dans les heures RH est noté ici : qui, quand, sur quoi. Le journal se consulte, il ne se modifie pas.</p>

      <Card><CardContent className="p-4">
        <form method="get" action="/planning-horaire/journal" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <label className={`${LABEL} lg:col-span-2`}>Sujet
            <select name="type" defaultValue={filter.group ?? ""} className={SELECT_CLASS}>
              <option value="">Tous les sujets</option>
              {JOURNAL_GROUP_KEYS.map((k) => <option key={k} value={k}>{JOURNAL_GROUPS[k].label}</option>)}
            </select>
          </label>
          <label className={LABEL}>Du
            <Input type="date" name="du" defaultValue={filter.from ? formatDay(filter.from) : ""} />
          </label>
          <label className={LABEL}>Au
            <Input type="date" name="au" defaultValue={filter.to ? formatDay(filter.to) : ""} />
          </label>
          <div className="flex items-end gap-2">
            <Button type="submit" className="flex-1">Filtrer</Button>
            {filtered && <a href="/planning-horaire/journal" className="px-2 py-2 text-sm text-pf-primary-ink underline">Tout voir</a>}
          </div>
        </form>
      </CardContent></Card>

      <Card><CardContent className="overflow-x-auto p-0">
        <table className="w-full min-w-[720px] text-sm">
          <caption className="px-3 py-2 text-left text-sm font-semibold text-slate-900">
            {v.total === 0 ? "Aucune ligne" : `${v.total} ligne${v.total > 1 ? "s" : ""}`}
            {v.pages > 1 && <span className="ml-2 font-normal text-slate-500">page {v.page} sur {v.pages}</span>}
          </caption>
          <thead className="bg-slate-50 text-left text-xs text-slate-500">
            <tr><th scope="col" className="px-3 py-2">Date et heure</th><th scope="col" className="px-3 py-2">Par</th><th scope="col" className="px-3 py-2">Action</th><th scope="col" className="px-3 py-2">Sujet</th><th scope="col" className="px-3 py-2">Détail</th></tr>
          </thead>
          <tbody>
            {v.rows.length === 0 && <tr><td colSpan={5} className="px-3 py-8 text-center text-slate-400">{filtered ? "Rien ne correspond à ces filtres." : "Le journal est vide pour l'instant."}</td></tr>}
            {v.rows.map((r) => (
              <tr key={r.id} className="border-t align-top">
                <td className="whitespace-nowrap px-3 py-2 tabular-nums text-slate-700">{when.format(r.at)}</td>
                <td className="max-w-48 truncate px-3 py-2 font-medium text-slate-900">{r.actor}</td>
                <td className="px-3 py-2"><span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${ACTION_STYLE[r.action] ?? "bg-slate-100 text-slate-600"}`}>{actionLabel(r.action)}</span></td>
                <td className="whitespace-nowrap px-3 py-2 text-slate-700">{entityLabel(r.entityType)}</td>
                <td className="max-w-md break-words px-3 py-2 text-slate-600">{r.detail || "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </CardContent></Card>

      {v.pages > 1 && (
        <nav aria-label="Pages du journal" className="flex items-center justify-between gap-3 text-sm">
          {v.page > 1 ? <a href={journalHref(filter, v.page - 1)} className="rounded-md border border-slate-200 px-3 py-2 text-pf-primary-ink">← Plus récent</a> : <span />}
          {v.page < v.pages ? <a href={journalHref(filter, v.page + 1)} className="rounded-md border border-slate-200 px-3 py-2 text-pf-primary-ink">Plus ancien →</a> : <span />}
        </nav>
      )}
    </div>
  )
}
