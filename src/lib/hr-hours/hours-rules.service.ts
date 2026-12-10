// Heures RH, lot 23 : lecture des règles de la convention collective d'une société (absentes : règle légale).
import type { PrismaClient } from "@prisma/client"
import { rulesFromRow, type HoursRules } from "@/lib/hr-hours/hours-rules.core"

export async function getHoursRules(db: { hrHoursRules: Pick<PrismaClient["hrHoursRules"], "findUnique"> }, companyId: string): Promise<HoursRules> {
  const row = await db.hrHoursRules.findUnique({ where: { companyId }, select: { complementaryCap: true, complementaryRatePct: true, overtimeRatePct: true } })
  return rulesFromRow(row)
}
