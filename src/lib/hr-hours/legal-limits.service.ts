/**
 * Heures RH, lot 34 : créneaux qui finissent juste avant la semaine affichée, pour mesurer le repos du premier jour.
 * Lecture bornée à la société de la session et aux salariés affichés ; aucune écriture.
 */
import type { PrismaClient } from "@prisma/client"
import { localParts } from "@/lib/hr-hours/hr-hours.core"
import { MIN_DAILY_REST_MINUTES, type TimedShift } from "@/lib/hr-hours/legal-limits.core"

export async function shiftsJustBefore(db: PrismaClient, companyId: string, employeeIds: readonly string[], from: Date, timeZone: string): Promise<TimedShift[]> {
  if (employeeIds.length === 0) return []
  const rows = await db.workShift.findMany({
    where: { companyId, employeeId: { in: [...employeeIds] }, startAt: { lt: from }, endAt: { gt: new Date(from.getTime() - MIN_DAILY_REST_MINUTES * 60_000) } },
    take: 2000,
    select: { id: true, employeeId: true, startAt: true, endAt: true, breakMinutes: true },
  })
  return rows.map((s) => ({
    id: s.id, employeeId: s.employeeId, day: localParts(s.startAt, timeZone).day, startMs: s.startAt.getTime(), endMs: s.endAt.getTime(),
    workMinutes: Math.max(0, Math.round((s.endAt.getTime() - s.startAt.getTime()) / 60_000) - s.breakMinutes),
  }))
}
