// Heures RH, lot 9 : lecture seule des fiches de la société de session pour la courbe des effectifs.
import type { PrismaClient } from "@prisma/client"
import { headcountByMonth, headcountFact, type HeadcountPoint } from "@/lib/hr-hours/headcount.core"

export async function getHeadcountSeries(db: PrismaClient, companyId: string, today: Date, months = 12): Promise<HeadcountPoint[]> {
  const employees = await db.employee.findMany({
    where: { companyId }, take: 5000,
    select: { active: true, hiredAt: true, createdAt: true, updatedAt: true, contracts: { where: { companyId }, select: { startDate: true, endDate: true } } },
  })
  return headcountByMonth(today, employees.map(headcountFact), months)
}
