/**
 * Heures RH, lot 34 : créneaux qui finissent juste avant la semaine affichée, pour mesurer le repos du premier jour.
 * Lecture bornée à la société de la session et aux salariés affichés ; aucune écriture.
 */
import { Prisma, type PrismaClient } from "@prisma/client"
import { addDays, localParts, localToUtc, mondayOf, parseDay } from "@/lib/hr-hours/hr-hours.core"
import { AVERAGE_WEEKS, MIN_DAILY_REST_MINUTES, legalAlerts, shiftLegalWarning, type TimedShift } from "@/lib/hr-hours/legal-limits.core"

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

/**
 * Lot 36 : minutes de travail planifiées par salarié sur les 12 semaines qui finissent avec la semaine du lundi `monday`
 * (créneaux qui commencent dans [lundi d'il y a 11 semaines 0 h, lundi suivant 0 h[, heure de la société ; pause
 * déduite, jamais négatif). Lecture bornée à la société et aux salariés demandés ; aucune écriture.
 */
export async function workMinutesOverTwelveWeeks(db: PrismaClient, companyId: string, employeeIds: readonly string[], monday: Date, timeZone: string): Promise<Map<string, number>> {
  if (employeeIds.length === 0) return new Map()
  const start = localToUtc(addDays(monday, -7 * (AVERAGE_WEEKS - 1)), 0, timeZone)
  const end = localToUtc(addDays(monday, 7), 0, timeZone)
  const rows = await db.$queryRaw<{ employeeId: string; minutes: number | bigint | null }[]>`
    SELECT "employeeId", SUM(GREATEST(0, ROUND(EXTRACT(EPOCH FROM ("endAt" - "startAt")) / 60) - "breakMinutes"))::bigint AS minutes
    FROM "work_shifts"
    WHERE "companyId" = ${companyId} AND "employeeId" IN (${Prisma.join([...employeeIds])}) AND "startAt" >= ${start} AND "startAt" < ${end}
    GROUP BY "employeeId"`
  return new Map(rows.map((r) => [r.employeeId, Number(r.minutes ?? 0)]))
}

/**
 * Lot 56 : avertissement des limites légales pour le créneau enregistré : semaine du salarié (heure de la société) et
 * créneaux qui finissent juste avant. Lecture seule, bornée à la société de la session et au seul salarié.
 */
export async function legalWarningForShift(db: PrismaClient, companyId: string, placed: { shiftId: string; employeeId: string; day: string }, timeZone: string): Promise<string | null> {
  const day = parseDay(placed.day)
  if (!day) return null
  const monday = mondayOf(day)
  const from = localToUtc(monday, 0, timeZone), to = localToUtc(addDays(monday, 7), 0, timeZone)
  const rows = await db.workShift.findMany({
    where: { companyId, employeeId: placed.employeeId, startAt: { gte: from, lt: to } },
    take: 200,
    select: { id: true, employeeId: true, startAt: true, endAt: true, breakMinutes: true },
  })
  const week: TimedShift[] = rows.map((s) => ({
    id: s.id, employeeId: s.employeeId, day: localParts(s.startAt, timeZone).day, startMs: s.startAt.getTime(), endMs: s.endAt.getTime(),
    workMinutes: Math.max(0, Math.round((s.endAt.getTime() - s.startAt.getTime()) / 60_000) - s.breakMinutes), breakMinutes: s.breakMinutes,
  }))
  const before = await shiftsJustBefore(db, companyId, [placed.employeeId], from, timeZone)
  // Lot 57 : début de la semaine suivante (repos du dimanche au lundi) et moyenne sur 12 semaines.
  const nextRows = await db.workShift.findMany({
    where: { companyId, employeeId: placed.employeeId, startAt: { gte: to, lt: new Date(to.getTime() + MIN_DAILY_REST_MINUTES * 60_000) } },
    take: 20,
    select: { id: true, employeeId: true, startAt: true, endAt: true },
  })
  const after: TimedShift[] = nextRows.map((s) => ({
    id: s.id, employeeId: s.employeeId, day: localParts(s.startAt, timeZone).day, startMs: s.startAt.getTime(), endMs: s.endAt.getTime(), workMinutes: 0,
  }))
  const twelveWeeks = await workMinutesOverTwelveWeeks(db, companyId, [placed.employeeId], monday, timeZone)
  return shiftLegalWarning(legalAlerts(week, before, { fromMs: from.getTime(), toMs: to.getTime() }, twelveWeeks), week, placed.shiftId, after)
}
