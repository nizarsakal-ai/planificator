import { NextResponse } from "next/server"
import type { PrismaClient } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { assertCronBearerAuth } from "@/lib/cron/assert-cron-bearer-auth"
import { isStaffMessagesPurgeEnabled, purgeExpiredStaffMessages } from "@/lib/hr-hours/staff-message-retention"

export const maxDuration = 60

// RGPD : une fois par jour, supprime les messages de la messagerie interne de plus d'un an.
// Protégé par CRON_SECRET ; sans STAFF_MESSAGES_PURGE_ENABLED="true", ne fait rien. Compteurs seulement dans les journaux.
export async function GET(
  req: Request,
  _context?: unknown,
  deps: { db: Pick<PrismaClient, "$executeRaw">; env?: Record<string, string | undefined> } = { db: prisma }
) {
  const unauthorized = assertCronBearerAuth(req)
  if (unauthorized) return unauthorized
  const headers = { "Cache-Control": "private, no-store" }
  if (!isStaffMessagesPurgeEnabled(deps.env)) {
    console.info("[messagerie][retention] désactivé")
    return NextResponse.json({ status: "SKIPPED", reason: "DISABLED" }, { headers })
  }
  try {
    const summary = await purgeExpiredStaffMessages(deps.db)
    console.info("[messagerie][retention] terminé", summary)
    return NextResponse.json({ status: "SUCCESS", ...summary }, { headers })
  } catch (error) {
    console.error("[messagerie][retention] échec", { name: error instanceof Error ? error.name : typeof error })
    return NextResponse.json({ code: "SERVER_ERROR" }, { status: 500, headers })
  }
}
