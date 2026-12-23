// Planificator Pilote, lot S3 — rapport mensuel « Mission accomplie » (le 1er du mois, mois précédent).
// Bearer CRON_SECRET ; désactivé par défaut (PILOT_MONTHLY_REPORT_ENABLED=true requis, sinon 404) ; sociétés inscrites seulement.
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { assertCronBearerAuth } from "@/lib/cron/assert-cron-bearer-auth"
import { isPilotReportEnabled } from "@/lib/pilot-mission/monthly-report.core"
import { runMonthlyReports } from "@/lib/pilot-mission/monthly-report.service"

export const dynamic = "force-dynamic"
export const maxDuration = 300

export async function GET(req: Request) {
  if (!isPilotReportEnabled()) return new NextResponse(null, { status: 404 })
  const denied = assertCronBearerAuth(req)
  if (denied) return denied
  try {
    const report = await runMonthlyReports(prisma, new Date())
    return NextResponse.json({ ok: true, ...report }, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    console.error("[cron] rapport mensuel Pilote en échec", error instanceof Error ? error.name : "erreur")
    return NextResponse.json({ ok: false }, { status: 500 })
  }
}
