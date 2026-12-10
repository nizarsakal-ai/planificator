// Heures RH, lot 1 : export Excel du rapport d'heures d'un mois. Drapeau HR_HOURS_ENABLED + ADMIN/SUPER_ADMIN ; la société
// vient de la session. Aucun calcul de paie.
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { hrHoursDenialStatus, resolveHrHoursAccess } from "@/lib/hr-hours/access"
import { monthPeriod } from "@/lib/hr-hours/hr-hours.core"
import { getHoursReport } from "@/lib/hr-hours/hr-hours.service"
import { hoursReportWorkbook } from "@/lib/hr-hours/hours-report-xlsx"

export const dynamic = "force-dynamic"
const none = (status: number) => new NextResponse(null, { status, headers: { "Cache-Control": "no-store" } })

export async function GET(request: Request, { params }: { params: Promise<{ mois: string }> }): Promise<Response> {
  const access = await resolveHrHoursAccess()
  if (!access.ok) return none(hrHoursDenialStatus(access.reason))
  const { mois } = await params
  const period = monthPeriod(mois)
  if (!period) return none(404)
  const companyId = access.context.companyId
  // Lot 11 : même filtre par service qu'à l'écran ; un identifiant d'une autre société ne correspond à aucun service.
  const wanted = new URL(request.url).searchParams.get("service")
  const department = wanted ? await prisma.hrDepartment.findFirst({ where: { id: wanted, companyId }, select: { id: true } }) : null
  const [report, company] = await Promise.all([
    getHoursReport(prisma, companyId, period.from, period.to, { departmentId: department?.id }),
    prisma.company.findUnique({ where: { id: companyId }, select: { name: true } }),
  ])
  const body = await hoursReportWorkbook({ rows: report.rows, mondays: report.mondays, from: period.from, to: period.to, companyName: company?.name ?? "", rules: report.rules })
  return new NextResponse(new Uint8Array(body), {
    status: 200,
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="rapport-heures-${mois}.xlsx"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
    },
  })
}
