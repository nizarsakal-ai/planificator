// Heures RH, lot 3 : présences du jour. Drapeaux HR_HOURS_ENABLED et HR_ATTENDANCE_ENABLED + ADMIN/SUPER_ADMIN.
import type { Metadata } from "next"
import { prisma } from "@/lib/prisma"
import { hrAttendancePageAccess } from "@/lib/hr-hours/access"
import { localParts, parseDay } from "@/lib/hr-hours/hr-hours.core"
import { companyTimeZone } from "@/lib/hr-hours/hr-hours.service"
import { serverNow } from "@/lib/billing/clock"
import { AdminOnlyNotice } from "@/components/stock/AdminOnlyNotice"
import { AttendanceDayView } from "@/components/hr-hours/AttendanceDayView"

export const metadata: Metadata = { title: "Présences" }

export default async function HrAttendanceTodayPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await hrAttendancePageAccess()
  if (!ctx) return <AdminOnlyNotice />
  const today = localParts(serverNow(), await companyTimeZone(prisma, ctx.companyId)).day
  return <AttendanceDayView ctx={ctx} day={parseDay(today) as Date} today={today} params={await searchParams} />
}
