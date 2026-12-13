import { NextResponse } from "next/server"
import type { PrismaClient } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { assertCronBearerAuth } from "@/lib/cron/assert-cron-bearer-auth"
import { isHrHoursPurgeEnabled, purgeExpiredHrHours } from "@/lib/hr-hours/hr-hours-retention"

export const maxDuration = 60

// RGPD : une fois par jour, supprime les heures et pointages des salariés de plus de 6 ans (mois entiers, période de pré-paie clôturée).
// Protégé par CRON_SECRET ; sans HR_HOURS_PURGE_ENABLED="true", ne fait rien. Compteurs seulement dans les journaux.
export async function GET(
  req: Request,
  _context?: unknown,
  deps: { db: Pick<PrismaClient, "$executeRaw">; env?: Record<string, string | undefined> } = { db: prisma }
) {
  const unauthorized = assertCronBearerAuth(req)
  if (unauthorized) return unauthorized
  const headers = { "Cache-Control": "private, no-store" }
  if (!isHrHoursPurgeEnabled(deps.env)) {
    console.info("[heures-rh][retention] désactivé")
    return NextResponse.json({ status: "SKIPPED", reason: "DISABLED" }, { headers })
  }
  try {
    const summary = await purgeExpiredHrHours(deps.db)
    console.info("[heures-rh][retention] terminé", summary)
    return NextResponse.json({ status: "SUCCESS", ...summary }, { headers })
  } catch (error) {
    console.error("[heures-rh][retention] échec", { name: error instanceof Error ? error.name : typeof error })
    return NextResponse.json({ code: "SERVER_ERROR" }, { status: 500, headers })
  }
}
