import { NextResponse } from "next/server"
import type { PrismaClient } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { assertCronBearerAuth } from "@/lib/cron/assert-cron-bearer-auth"
import { isAcquisitionEmailsPurgeEnabled, purgeExpiredAcquisitionEmails } from "@/lib/acquisition/acquisition-email-retention"

export const maxDuration = 60

// RGPD : une fois par jour, efface le contenu des demandes clients reçues par e-mail, non transformées en chantier, de plus de 12 mois.
// Protégé par CRON_SECRET ; sans ACQUISITION_EMAILS_PURGE_ENABLED="true", ne fait rien. Compteurs seulement dans les journaux.
export async function GET(
  req: Request,
  _context?: unknown,
  deps: { db: Pick<PrismaClient, "$queryRaw">; env?: Record<string, string | undefined> } = { db: prisma }
) {
  const unauthorized = assertCronBearerAuth(req)
  if (unauthorized) return unauthorized
  const headers = { "Cache-Control": "private, no-store" }
  if (!isAcquisitionEmailsPurgeEnabled(deps.env)) {
    console.info("[acquisition][retention] désactivé")
    return NextResponse.json({ status: "SKIPPED", reason: "DISABLED" }, { headers })
  }
  try {
    const summary = await purgeExpiredAcquisitionEmails(deps.db)
    console.info("[acquisition][retention] terminé", summary)
    return NextResponse.json({ status: "SUCCESS", ...summary }, { headers })
  } catch (error) {
    console.error("[acquisition][retention] échec", { name: error instanceof Error ? error.name : typeof error })
    return NextResponse.json({ code: "SERVER_ERROR" }, { status: 500, headers })
  }
}
