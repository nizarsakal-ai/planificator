// Heures RH, lots 23 et 24 : lecture des règles de la convention collective d'une société (absentes : règle légale).
import type { PrismaClient } from "@prisma/client"
import { rulesFromRow, type HoursRules } from "@/lib/hr-hours/hours-rules.core"

export async function getHoursRules(db: { hrHoursRules: Pick<PrismaClient["hrHoursRules"], "findUnique"> }, companyId: string): Promise<HoursRules> {
  const row = await db.hrHoursRules.findUnique({ where: { companyId }, select: { complementaryCap: true, complementaryRatePct: true, overtimeRatePct: true, nightStartMinute: true, nightEndMinute: true, holidayMask: true, annualOvertimeQuotaHours: true } })
  return rulesFromRow(row)
}
