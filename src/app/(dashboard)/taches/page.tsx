import type { Metadata } from "next"
import Link from "next/link"
import { redirect } from "next/navigation"
import { auth } from "@/auth"
import { prisma } from "@/lib/prisma"
import { PageBanner } from "@/components/layout/PageBanner"
import { Card, CardContent } from "@/components/ui/card"
import { ClipboardCheck } from "@/components/icons/icones"
import { NouvelleTacheDialog } from "@/components/tasks/NouvelleTacheDialog"
import { TaskRowActions } from "@/components/tasks/TaskRowActions"
import { TASK_PRIORITY_LABELS, TASK_STATUSES, TASK_STATUS_LABELS, type TaskPriority, type TaskStatus } from "@/lib/tasks/task.schema"
import { isTaskOverdue } from "@/lib/tasks/task-manage.core"

export const metadata: Metadata = { title: "Tâches" }

const dateFr = new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" })
const PRIORITY_CLASS: Record<TaskPriority, string> = { HIGH: "bg-red-100 text-red-700", MEDIUM: "bg-amber-100 text-amber-800", LOW: "bg-slate-100 text-slate-600" }
const PRIORITY_RANK: Record<TaskPriority, number> = { HIGH: 0, MEDIUM: 1, LOW: 2 }
const MAX_ROWS = 300

/** 13/12/2026 — écran Tâches : liste de l'entreprise de session, filtrée par statut ; réservé aux administrateurs (comme la création). */
export default async function TachesPage({ searchParams }: { searchParams: Promise<{ statut?: string }> }) {
  const session = await auth()
  if (!session?.user) redirect("/login")
  if (!["ADMIN", "SUPER_ADMIN"].includes(session.user.role) || !session.user.companyId) redirect("/dashboard")
  const companyId = session.user.companyId
  const { statut } = await searchParams
  const filter: TaskStatus | "OPEN" | "ALL" = (TASK_STATUSES as readonly string[]).includes(statut ?? "") ? (statut as TaskStatus) : statut === "ALL" ? "ALL" : "OPEN"

  const [tasksRaw, counts, employees, worksites] = await Promise.all([
    prisma.task.findMany({
      where: { companyId, ...(filter === "ALL" ? {} : filter === "OPEN" ? { status: { in: ["TODO", "IN_PROGRESS"] } } : { status: filter }) },
      select: { id: true, title: true, description: true, status: true, priority: true, dueDate: true, assignee: { select: { firstName: true, lastName: true } }, worksite: { select: { id: true, name: true } } },
      orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }],
      take: MAX_ROWS,
    }),
    prisma.task.groupBy({ by: ["status"], where: { companyId }, _count: { _all: true } }),
    prisma.employee.findMany({ where: { companyId, active: true }, select: { id: true, firstName: true, lastName: true }, orderBy: [{ lastName: "asc" }, { firstName: "asc" }] }),
    prisma.worksite.findMany({ where: { companyId }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
  ])
  const now = new Date()
  const tasks = [...tasksRaw].sort((a, b) => Number(isTaskOverdue(b, now)) - Number(isTaskOverdue(a, now)) || (a.dueDate?.getTime() ?? Infinity) - (b.dueDate?.getTime() ?? Infinity) || PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority])
  const count = (s: TaskStatus) => counts.find((c) => c.status === s)?._count._all ?? 0
  const open = count("TODO") + count("IN_PROGRESS")
  const total = open + count("DONE")
  const overdue = tasks.filter((t) => isTaskOverdue(t, now)).length
  const tabs: { key: string; label: string; n: number }[] = [
    { key: "OPEN", label: "À traiter", n: open },
    ...TASK_STATUSES.map((s) => ({ key: s, label: TASK_STATUS_LABELS[s], n: count(s) })),
    { key: "ALL", label: "Toutes", n: total },
  ]

  return (
    <div className="space-y-6">
      <PageBanner theme="reserves" title="Tâches" subtitle={<>{open} tâche{open > 1 ? "s" : ""} à traiter{overdue > 0 ? ` · ${overdue} en retard` : ""}</>} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Filtrer par statut" className="flex flex-wrap gap-2">
          {tabs.map((t) => (
            <Link key={t.key} href={t.key === "OPEN" ? "/taches" : `/taches?statut=${t.key}`} aria-current={filter === t.key ? "page" : undefined}
              className={`rounded-full border px-3 py-1 text-sm ${filter === t.key ? "border-pf-primary bg-pf-primary text-white" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"}`}>
              {t.label} <span className="tabular-nums opacity-80">{t.n}</span>
            </Link>
          ))}
        </nav>
        <NouvelleTacheDialog employees={employees} worksites={worksites} />
      </div>

      {tasks.length === 0 ? (
        <Card><CardContent className="py-16 text-center">
          <ClipboardCheck className="mx-auto mb-3 h-10 w-10 text-slate-200" />
          <p className="font-medium text-slate-400">Aucune tâche dans cette liste.</p>
          <p className="mt-1 text-sm text-slate-400">Cliquez sur « Nouvelle tâche » pour en créer une.</p>
        </CardContent></Card>
      ) : (
        <Card><CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs text-slate-500">
                <tr><th className="px-3 py-2">Tâche</th><th className="px-3 py-2">Priorité</th><th className="px-3 py-2">Échéance</th><th className="px-3 py-2">Assignée à</th><th className="px-3 py-2">Chantier</th><th className="px-3 py-2 text-right">Statut</th></tr>
              </thead>
              <tbody>
                {tasks.map((t) => {
                  const late = isTaskOverdue(t, now)
                  return (
                    <tr key={t.id} className="border-t align-top">
                      <td className="px-3 py-2">
                        <p className={`font-medium ${t.status === "DONE" ? "text-slate-400 line-through" : "text-slate-900"}`}>{t.title}</p>
                        {t.description && <p className="mt-0.5 line-clamp-2 whitespace-pre-line text-xs text-slate-500">{t.description}</p>}
                      </td>
                      <td className="px-3 py-2"><span className={`rounded-full px-2 py-0.5 text-xs font-medium ${PRIORITY_CLASS[t.priority]}`}>{TASK_PRIORITY_LABELS[t.priority]}</span></td>
                      <td className={`px-3 py-2 tabular-nums ${late ? "font-medium text-red-600" : "text-slate-600"}`}>{t.dueDate ? dateFr.format(t.dueDate) : "—"}{late && <span className="ml-1 text-xs">(en retard)</span>}</td>
                      <td className="px-3 py-2 text-slate-600">{t.assignee ? `${t.assignee.firstName} ${t.assignee.lastName}` : "—"}</td>
                      <td className="px-3 py-2">{t.worksite ? <Link className="text-slate-700 underline" href={`/chantiers/${t.worksite.id}`}>{t.worksite.name}</Link> : <span className="text-slate-400">—</span>}</td>
                      <td className="px-3 py-2"><TaskRowActions id={t.id} status={t.status} title={t.title} /></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          {tasksRaw.length === MAX_ROWS && <p className="border-t p-3 text-xs text-slate-500">Affichage limité aux {MAX_ROWS} premières tâches : filtrez par statut pour voir les autres.</p>}
        </CardContent></Card>
      )}
    </div>
  )
}
