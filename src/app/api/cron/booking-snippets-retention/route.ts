import { NextResponse } from "next/server"
import type { PrismaClient } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { assertCronBearerAuth } from "@/lib/cron/assert-cron-bearer-auth"
import { isBookingSnippetsPurgeEnabled, purgeExpiredBookingSnippets } from "@/lib/booking/booking-snippet-retention"

export const maxDuration = 60

// RGPD : une fois par jour, efface les extraits d'e-mails Booking 12 mois après la fin du séjour (le séjour reste).
// Protégé par CRON_SECRET ; sans BOOKING_SNIPPETS_PURGE_ENABLED="true", ne fait rien. Compteurs seulement dans les journaux.
export async function GET(
  req: Request,
  _context?: unknown,
  deps: { db: Pick<PrismaClient, "$executeRaw">; env?: Record<string, string | undefined> } = { db: prisma }
) {
  const unauthorized = assertCronBearerAuth(req)
  if (unauthorized) return unauthorized
  const headers = { "Cache-Control": "private, no-store" }
  if (!isBookingSnippetsPurgeEnabled(deps.env)) {
    console.info("[booking][retention] désactivé")
    return NextResponse.json({ status: "SKIPPED", reason: "DISABLED" }, { headers })
  }
  try {
    const summary = await purgeExpiredBookingSnippets(deps.db)
    console.info("[booking][retention] terminé", summary)
    return NextResponse.json({ status: "SUCCESS", ...summary }, { headers })
  } catch (error) {
    console.error("[booking][retention] échec", { name: error instanceof Error ? error.name : typeof error })
    return NextResponse.json({ code: "SERVER_ERROR" }, { status: 500, headers })
  }
}
