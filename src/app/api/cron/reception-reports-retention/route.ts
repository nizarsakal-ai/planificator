import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { assertCronBearerAuth } from "@/lib/cron/assert-cron-bearer-auth"
import { isReceptionPvPurgeEnabled, purgeExpiredReceptionReports, type ReceptionRetentionDb } from "@/lib/reserves/reception-retention"

export const maxDuration = 60

// RGPD : une fois par jour, supprime les procès-verbaux de réception et les réserves des chantiers réceptionnés depuis plus de 10 ans.
// Protégé par CRON_SECRET ; sans RECEPTION_PV_PURGE_ENABLED="true", ne fait rien. Compteurs seulement dans les journaux.
export async function GET(
  req: Request,
  _context?: unknown,
  deps: { db: ReceptionRetentionDb; env?: Record<string, string | undefined> } = { db: prisma }
) {
  const unauthorized = assertCronBearerAuth(req)
  if (unauthorized) return unauthorized
  const headers = { "Cache-Control": "private, no-store" }
  if (!isReceptionPvPurgeEnabled(deps.env)) {
    console.info("[proces-verbaux][retention] désactivé")
    return NextResponse.json({ status: "SKIPPED", reason: "DISABLED" }, { headers })
  }
  try {
    const summary = await purgeExpiredReceptionReports(deps.db)
    console.info("[proces-verbaux][retention] terminé", summary)
    return NextResponse.json({ status: "SUCCESS", ...summary }, { headers })
  } catch (error) {
    console.error("[proces-verbaux][retention] échec", { name: error instanceof Error ? error.name : typeof error })
    return NextResponse.json({ code: "SERVER_ERROR" }, { status: 500, headers })
  }
}
