import { NextResponse } from "next/server"
import type { PrismaClient } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { assertCronBearerAuth } from "@/lib/cron/assert-cron-bearer-auth"
import { isShiftOffersPurgeEnabled, purgeExpiredShiftOffers } from "@/lib/hr-hours/shift-offer-retention"

export const maxDuration = 60

// RGPD : une fois par jour, supprime les propositions de remplacement terminées dont le créneau a fini depuis plus d'un an.
// Protégé par CRON_SECRET ; sans SHIFT_OFFERS_PURGE_ENABLED="true", ne fait rien. Compteurs seulement dans les journaux.
export async function GET(
  req: Request,
  _context?: unknown,
  deps: { db: Pick<PrismaClient, "$executeRaw">; env?: Record<string, string | undefined> } = { db: prisma }
) {
  const unauthorized = assertCronBearerAuth(req)
  if (unauthorized) return unauthorized
  const headers = { "Cache-Control": "private, no-store" }
  if (!isShiftOffersPurgeEnabled(deps.env)) {
    console.info("[remplacements][retention] désactivé")
    return NextResponse.json({ status: "SKIPPED", reason: "DISABLED" }, { headers })
  }
  try {
    const summary = await purgeExpiredShiftOffers(deps.db)
    console.info("[remplacements][retention] terminé", summary)
    return NextResponse.json({ status: "SUCCESS", ...summary }, { headers })
  } catch (error) {
    console.error("[remplacements][retention] échec", { name: error instanceof Error ? error.name : typeof error })
    return NextResponse.json({ code: "SERVER_ERROR" }, { status: 500, headers })
  }
}
