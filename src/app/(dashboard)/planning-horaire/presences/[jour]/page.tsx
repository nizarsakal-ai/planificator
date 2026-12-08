// Heures RH, lot 3 : présences d'un jour donné (adresse = « AAAA-MM-JJ » ; jour inexistant ou à venir ⇒ 404).
import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { prisma } from "@/lib/prisma"
import { hrAttendanceScopePageAccess } from "@/lib/hr-hours/access"
import { localParts, parseDay } from "@/lib/hr-hours/hr-hours.core"
import { companyTimeZone } from "@/lib/hr-hours/hr-hours.service"
import { serverNow } from "@/lib/billing/clock"
import { AdminOnlyNotice } from "@/components/stock/AdminOnlyNotice"
import { AttendanceDayView } from "@/components/hr-hours/AttendanceDayView"

export const metadata: Metadata = { title: "Présences" }

export default async function HrAttendanceDayPage({ params, searchParams }: { params: Promise<{ jour: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await hrAttendanceScopePageAccess()
  if (!ctx) return <AdminOnlyNotice />
  const key = (await params).jour
  const day = parseDay(key)
  const today = localParts(serverNow(), await companyTimeZone(prisma, ctx.companyId)).day
  if (!day || key > today) notFound()
  return <AttendanceDayView ctx={ctx} day={day} today={today} params={await searchParams} />
}
