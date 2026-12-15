// Heures RH, lot 1 : rapport d'heures d'un mois donné (adresse « AAAA-MM » ; autre forme ⇒ 404).
import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { hrHoursPageAccess } from "@/lib/hr-hours/access"
import { monthPeriod } from "@/lib/hr-hours/hr-hours.core"
import { AdminOnlyNotice } from "@/components/stock/AdminOnlyNotice"
import { HoursReportView } from "@/components/hr-hours/HoursReportView"

export const metadata: Metadata = { title: "Rapport d'heures" }

export default async function HrHoursReportPage({ params, searchParams }: { params: Promise<{ mois: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await hrHoursPageAccess()
  if (!ctx) return <AdminOnlyNotice />
  const period = monthPeriod((await params).mois)
  if (!period) notFound()
  const service = (await searchParams).service
  return <HoursReportView ctx={ctx} from={period.from} to={period.to} service={typeof service === "string" ? service : undefined} />
}
