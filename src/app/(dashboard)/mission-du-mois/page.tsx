// Planificator Pilote, lot S1 (23/12/2026) : « Mission du mois » de la société active — travail fait, en attente et en
// retard, à partir des données existantes. LECTURE SEULE : aucune action, chaque ligne ouvre la page existante concernée.
// Réservé à ADMIN/SUPER_ADMIN avec société (la société vient TOUJOURS de la session) ; autres rôles : refus rendu sur place.
import type { Metadata } from "next"
import Link from "next/link"
import { redirect } from "next/navigation"
import { auth } from "@/auth"
import { prisma } from "@/lib/prisma"
import { PageBanner } from "@/components/layout/PageBanner"
import { AdminOnlyNotice } from "@/components/stock/AdminOnlyNotice"
import { Card, CardContent } from "@/components/ui/card"
import { serverNow } from "@/lib/billing/clock"
import { formatEuro } from "@/lib/billing/money"
import { missionOfMonth } from "@/lib/pilot-mission/mission.queries"
import { monthKey, monthLabel, parseMonth, shiftMonth, type ItemState } from "@/lib/pilot-mission/mission.core"
import { backlogLine, pilotReportSince } from "@/lib/pilot-mission/monthly-report.core"

export const metadata: Metadata = { title: "Mission du mois" }

const STATE: Record<ItemState, { text: string; className: string }> = {
  DONE: { text: "Fait", className: "text-green-700" },
  OK: { text: "À jour", className: "text-green-700" },
  PENDING: { text: "En attente", className: "text-amber-700" },
  LATE: { text: "En retard", className: "text-red-700" },
  NONE: { text: "—", className: "text-slate-400" },
}

export default async function MissionDuMoisPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await auth()
  if (!session?.user) redirect("/login")
  const companyId = session.user.companyId
  if (!["ADMIN", "SUPER_ADMIN"].includes(session.user.role) || !companyId) return <AdminOnlyNotice />

  const params = await searchParams
  const now = serverNow()
  const month = parseMonth(params.mois, now)
  const current = parseMonth(undefined, now)
  // Lot S8 : même séparation que le rapport mensuel — l'historique repris (avant le début du service) est compté à part.
  const since = pilotReportSince()
  const [view, company] = await Promise.all([
    missionOfMonth(prisma, companyId, month, now, process.env, since ? { backlogBefore: since } : {}),
    prisma.company.findUnique({ where: { id: companyId }, select: { name: true } }),
  ])
  const backlog = backlogLine(view)
  const prev = shiftMonth(month, -1)
  const next = shiftMonth(month, 1)
  const isCurrent = monthKey(month) === monthKey(current)
  const tile = (label: string, value: number, cls: string) => (
    <div className={`rounded-lg p-4 ${cls}`}><p className="text-sm">{label}</p><p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p></div>
  )

  return (
    <div className="space-y-4">
      <PageBanner theme="dashboard" title="Mission du mois" subtitle={<>{company?.name ?? "Société"} · {view.label}</>} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-slate-500">Lecture seule : ce qui a été fait ce mois-ci, ce qui attend et ce qui est en retard à ce jour.</p>
        <nav aria-label="Mois" className="flex items-center gap-1">
          <Link href={`/mission-du-mois?mois=${monthKey(prev)}`} className="rounded-md border px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50">← {monthLabel(prev)}</Link>
          {!isCurrent && <Link href={`/mission-du-mois?mois=${monthKey(next)}`} className="rounded-md border px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50">{monthLabel(next)} →</Link>}
          {!isCurrent && <Link href="/mission-du-mois" className="rounded-md border px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50">Mois en cours</Link>}
          <Link href={`/mission-du-mois/rapport?mois=${monthKey(month)}`} className="rounded-md border px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50">Rapport du mois</Link>
        </nav>
      </div>

      <div className="grid grid-cols-3 gap-3" data-mission-totaux="">
        {tile("Fait", view.totals.done, "bg-green-50 text-green-800")}
        {tile("En attente", view.totals.pending, "bg-amber-50 text-amber-800")}
        {tile("En retard", view.totals.late, "bg-red-50 text-red-800")}
      </div>

      <Card><CardContent className="divide-y p-0">
        {view.sections.map((sec) => (
          <section key={sec.key} aria-labelledby={`mission-${sec.key}`} className="px-4 py-3">
            <h2 id={`mission-${sec.key}`} className="mb-1 text-sm font-semibold text-slate-900">{sec.title}</h2>
            <ul className="space-y-0.5">
              {sec.items.map((it) => (
                <li key={it.key}>
                  <Link href={it.href} className="flex items-baseline justify-between gap-3 rounded px-1 py-1 text-sm text-slate-700 hover:bg-slate-50">
                    <span>{it.label}{it.amountCents !== undefined && <span className="tabular-nums text-slate-500"> · {formatEuro(it.amountCents)} TTC</span>}</span>
                    <span className={`shrink-0 text-xs font-medium ${STATE[it.state].className}`}>{STATE[it.state].text}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </CardContent></Card>
      {backlog && <p className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-2 text-sm text-slate-600">{backlog}</p>}
      <p className="text-xs text-slate-400">Chaque ligne ouvre la page existante concernée. Rien n&apos;est modifié depuis ce tableau. Les données sont prêtes pour votre expert-comptable ; la tenue de la comptabilité reste la sienne.</p>
    </div>
  )
}
