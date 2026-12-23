// Planificator Pilote, lot S2 (23/12/2026) : file de contrôle de l'opérateur, toutes sociétés clientes confondues.
// Ce qui demande un œil humain (pièce incertaine, opération sans pièce, brouillon qui traîne, impayé après relances,
// échéance de salarié dépassée). « Vérifié » retire la ligne et garde la trace ; la pièce n'est jamais modifiée.
// Réservé au SUPER_ADMIN ; autres rôles : refus rendu sur place.
import type { Metadata } from "next"
import Link from "next/link"
import { redirect } from "next/navigation"
import { auth } from "@/auth"
import { prisma } from "@/lib/prisma"
import { PageBanner } from "@/components/layout/PageBanner"
import { Card, CardContent } from "@/components/ui/card"
import { ReviewCheckButton } from "@/components/pilot-mission/ReviewCheckButton"
import { serverNow } from "@/lib/billing/clock"
import { filterQueue, parseReviewFilter, REVIEW_KIND_LABELS, REVIEW_KINDS } from "@/lib/pilot-mission/review-queue.core"
import { recentChecks, reviewQueue } from "@/lib/pilot-mission/review-queue.queries"

export const metadata: Metadata = { title: "File de contrôle" }

const dateTimeFr = new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" })

export default async function FileDeControlePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await auth()
  if (!session?.user) redirect("/login")
  if (session.user.role !== "SUPER_ADMIN") {
    return <div role="alert" className="rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-800">Cette page est réservée au super-administrateur.</div>
  }
  const params = await searchParams
  const [{ items, companies }, recent] = await Promise.all([reviewQueue(prisma, serverNow()), recentChecks(prisma)])
  const filter = parseReviewFilter(params, companies)
  const shown = filterQueue(items, filter)
  const href = (c: string | null, k: string | null) => {
    const q = new URLSearchParams()
    if (c) q.set("societe", c)
    if (k) q.set("type", k)
    const s = q.toString()
    return s ? `/file-de-controle?${s}` : "/file-de-controle"
  }
  const chip = (to: string, label: string, current: boolean) => (
    <Link key={to + label} href={to} aria-current={current ? "page" : undefined} className={`rounded-md border px-3 py-1 text-sm ${current ? "bg-pf-primary text-white" : "text-slate-700 hover:bg-slate-50"}`}>{label}</Link>
  )

  return (
    <div className="space-y-4">
      <PageBanner theme="dashboard" title="File de contrôle" subtitle={<>{items.length} élément{items.length > 1 ? "s" : ""} à vérifier, toutes sociétés</>} />

      <nav aria-label="Société" className="flex flex-wrap gap-1">
        {chip(href(null, filter.kind), "Toutes les sociétés", filter.companyId === null)}
        {[...companies].map(([id, name]) => chip(href(id, filter.kind), name, filter.companyId === id))}
      </nav>
      <nav aria-label="Type" className="flex flex-wrap gap-1">
        {chip(href(filter.companyId, null), "Tous les types", filter.kind === null)}
        {REVIEW_KINDS.map((k) => chip(href(filter.companyId, k), `${REVIEW_KIND_LABELS[k]} (${filterQueue(items, { companyId: filter.companyId, kind: k }).length})`, filter.kind === k))}
      </nav>

      <Card><CardContent className="p-0">
        {shown.length === 0 && <p className="px-4 py-8 text-center text-sm text-slate-500">Rien à vérifier : la file est vide.</p>}
        <ul className="divide-y">
          {shown.map((i) => (
            <li key={`${i.kind}-${i.targetId}-${i.version}`} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm sm:flex-nowrap">
              <div className="w-40 shrink-0">
                <p className="text-xs font-medium text-slate-700">{i.companyName}</p>
                <p className="text-xs text-slate-500">{REVIEW_KIND_LABELS[i.kind]} · {i.days === 0 ? "aujourd'hui" : `${i.days} j`}</p>
              </div>
              <Link href={i.href} className="min-w-0 flex-1 text-slate-800 hover:underline">{i.label}</Link>
              <ReviewCheckButton companyId={i.companyId} kind={i.kind} targetId={i.targetId} version={i.version} label={i.label} />
            </li>
          ))}
        </ul>
      </CardContent></Card>

      <p className="text-xs text-slate-400">Chaque ligne ouvre la pièce dans la société active : choisissez d&apos;abord la bonne société dans le sélecteur. « Vérifié » retire la ligne et garde la trace (qui, quand) ; la pièce elle-même n&apos;est pas modifiée. Si elle change d&apos;état, elle revient dans la file.</p>

      {recent.length > 0 && (
        <Card><CardContent className="p-4">
          <h2 className="mb-2 text-sm font-semibold text-slate-900">Derniers contrôles</h2>
          <ul className="space-y-1 text-sm text-slate-600">
            {recent.map((r) => <li key={r.id}>{dateTimeFr.format(r.checkedAt)} · {r.companyName} · {REVIEW_KIND_LABELS[r.kind as keyof typeof REVIEW_KIND_LABELS] ?? r.kind} · vérifié par {r.by}</li>)}
          </ul>
        </CardContent></Card>
      )}
    </div>
  )
}
