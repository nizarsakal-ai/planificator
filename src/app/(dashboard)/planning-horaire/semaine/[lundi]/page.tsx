// Heures RH, lot 1 : planning à l'heure d'une semaine donnée (adresse = lundi « AAAA-MM-JJ » ; tout autre jour ⇒ 404).
import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { prisma } from "@/lib/prisma"
import { hrHoursPageAccess } from "@/lib/hr-hours/access"
import { localParts, mondayOf, parseDay } from "@/lib/hr-hours/hr-hours.core"
import { companyTimeZone } from "@/lib/hr-hours/hr-hours.service"
import { serverNow } from "@/lib/billing/clock"
import { AdminOnlyNotice } from "@/components/stock/AdminOnlyNotice"
import { WeekPlanningView } from "@/components/hr-hours/WeekPlanningView"

export const metadata: Metadata = { title: "Planning horaire" }

export default async function HrHoursWeekPage({ params, searchParams }: { params: Promise<{ lundi: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await hrHoursPageAccess()
  if (!ctx) return <AdminOnlyNotice />
  const monday = parseDay((await params).lundi)
  if (!monday || mondayOf(monday).getTime() !== monday.getTime()) notFound()
  const today = localParts(serverNow(), await companyTimeZone(prisma, ctx.companyId)).day
  return <WeekPlanningView ctx={ctx} monday={monday} today={today} params={await searchParams} />
}
