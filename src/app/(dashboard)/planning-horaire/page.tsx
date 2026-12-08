// Heures RH, lot 1 : planning à l'heure, semaine en cours. Drapeau HR_HOURS_ENABLED + ADMIN/SUPER_ADMIN ; refus rendu sur
// place avant toute lecture métier (AdminOnlyNotice).
import type { Metadata } from "next"
import { prisma } from "@/lib/prisma"
import { hrHoursPageAccess } from "@/lib/hr-hours/access"
import { localParts, mondayOf, parseDay } from "@/lib/hr-hours/hr-hours.core"
import { companyTimeZone } from "@/lib/hr-hours/hr-hours.service"
import { serverNow } from "@/lib/billing/clock"
import { AdminOnlyNotice } from "@/components/stock/AdminOnlyNotice"
import { WeekPlanningView } from "@/components/hr-hours/WeekPlanningView"

export const metadata: Metadata = { title: "Planning horaire" }

export default async function HrHoursWeekNowPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await hrHoursPageAccess()
  if (!ctx) return <AdminOnlyNotice />
  const today = localParts(serverNow(), await companyTimeZone(prisma, ctx.companyId)).day
  return <WeekPlanningView ctx={ctx} monday={mondayOf(parseDay(today) as Date)} today={today} params={await searchParams} />
}
