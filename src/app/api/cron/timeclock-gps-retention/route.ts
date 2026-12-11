import { NextResponse } from "next/server"
import type { PrismaClient } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { assertCronBearerAuth } from "@/lib/cron/assert-cron-bearer-auth"
import { isTimeclockGpsPurgeEnabled, purgeExpiredTimeclockPositions } from "@/lib/hr-hours/gps-retention"

export const maxDuration = 60

// RGPD : une fois par jour, efface les positions GPS des pointages de plus de 2 mois (les heures restent).
// Protégé par CRON_SECRET ; sans TIMECLOCK_GPS_PURGE_ENABLED="true", ne fait rien. Compteurs seulement dans les journaux.
export async function GET(
  req: Request,
  _context?: unknown,
  deps: { db: Pick<PrismaClient, "$executeRaw">; env?: Record<string, string | undefined> } = { db: prisma }
) {
  const unauthorized = assertCronBearerAuth(req)
  if (unauthorized) return unauthorized
  const headers = { "Cache-Control": "private, no-store" }
  if (!isTimeclockGpsPurgeEnabled(deps.env)) {
    console.info("[pointage][gps-retention] désactivé")
    return NextResponse.json({ status: "SKIPPED", reason: "DISABLED" }, { headers })
  }
  try {
    const summary = await purgeExpiredTimeclockPositions(deps.db)
    console.info("[pointage][gps-retention] terminé", summary)
    return NextResponse.json({ status: "SUCCESS", ...summary }, { headers })
  } catch (error) {
    console.error("[pointage][gps-retention] échec", { name: error instanceof Error ? error.name : typeof error })
    return NextResponse.json({ code: "SERVER_ERROR" }, { status: 500, headers })
  }
}
