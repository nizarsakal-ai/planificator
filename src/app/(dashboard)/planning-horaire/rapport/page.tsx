// Heures RH, lot 1 : rapport d'heures du mois en cours. Drapeau HR_HOURS_ENABLED + ADMIN/SUPER_ADMIN.
import type { Metadata } from "next"
import { prisma } from "@/lib/prisma"
import { hrHoursPageAccess } from "@/lib/hr-hours/access"
import { localParts, monthPeriod } from "@/lib/hr-hours/hr-hours.core"
import { companyTimeZone } from "@/lib/hr-hours/hr-hours.service"
import { serverNow } from "@/lib/billing/clock"
import { AdminOnlyNotice } from "@/components/stock/AdminOnlyNotice"
import { HoursReportView } from "@/components/hr-hours/HoursReportView"

export const metadata: Metadata = { title: "Rapport d'heures" }

export default async function HrHoursReportNowPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await hrHoursPageAccess()
  if (!ctx) return <AdminOnlyNotice />
  const today = localParts(serverNow(), await companyTimeZone(prisma, ctx.companyId)).day
  const period = monthPeriod(today.slice(0, 7)) as { from: Date; to: Date }
  const service = (await searchParams).service
  return <HoursReportView ctx={ctx} from={period.from} to={period.to} service={typeof service === "string" ? service : undefined} />
}
