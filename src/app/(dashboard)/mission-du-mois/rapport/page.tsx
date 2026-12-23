// Planificator Pilote, lot S3 : aperçu du rapport mensuel « Mission accomplie » de la société active, tel qu'il serait
// envoyé au gérant (mois précédent par défaut). LECTURE SEULE : aucun envoi depuis cette page.
// Réservé à ADMIN/SUPER_ADMIN avec société (société de la session) ; autres rôles : refus rendu sur place.
import type { Metadata } from "next"
import Link from "next/link"
import { redirect } from "next/navigation"
import { auth } from "@/auth"
import { prisma } from "@/lib/prisma"
import { PageBanner } from "@/components/layout/PageBanner"
import { AdminOnlyNotice } from "@/components/stock/AdminOnlyNotice"
import { serverNow } from "@/lib/billing/clock"
import { appBaseUrl } from "@/lib/billing/settings"
import { missionOfMonth } from "@/lib/pilot-mission/mission.queries"
import { monthKey, monthLabel, parseMonth } from "@/lib/pilot-mission/mission.core"
import { isPilotReportEnabled, monthlyReportMail, pilotReportCompanyIds, pilotReportSince, reportMonthOf } from "@/lib/pilot-mission/monthly-report.core"

export const metadata: Metadata = { title: "Rapport mensuel" }

export default async function RapportMensuelPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await auth()
  if (!session?.user) redirect("/login")
  const companyId = session.user.companyId
  if (!["ADMIN", "SUPER_ADMIN"].includes(session.user.role) || !companyId) return <AdminOnlyNotice />
  const params = await searchParams
  const now = serverNow()
  const month = typeof params.mois === "string" ? parseMonth(params.mois, now) : reportMonthOf(parseMonth(undefined, now))
  const since = pilotReportSince()
  const [view, company] = await Promise.all([
    missionOfMonth(prisma, companyId, month, now, process.env, since ? { backlogBefore: since } : {}),
    prisma.company.findUnique({ where: { id: companyId }, select: { name: true } }),
  ])
  const mail = monthlyReportMail(view, company?.name ?? "Société", appBaseUrl())
  const enrolled = isPilotReportEnabled() && pilotReportCompanyIds().includes(companyId)

  return (
    <div className="space-y-4">
      <PageBanner theme="dashboard" title="Rapport mensuel" subtitle={<>Aperçu · {monthLabel(month)}</>} />
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <p className="text-slate-600">
          {enrolled ? "Envoi automatique le 1er du mois aux administrateurs de la société." : "Envoi automatique non activé pour cette société : aperçu seulement."}
        </p>
        <Link href={`/mission-du-mois?mois=${monthKey(month)}`} className="rounded-md border px-3 py-1.5 text-slate-700 hover:bg-slate-50">← Mission du mois</Link>
      </div>
      <p className="text-sm"><span className="text-slate-500">Objet :</span> {mail.subject}</p>
      <iframe title={`Aperçu du rapport ${monthLabel(month)}`} srcDoc={mail.html} sandbox="" className="h-[720px] w-full rounded-lg border bg-white" />
    </div>
  )
}
