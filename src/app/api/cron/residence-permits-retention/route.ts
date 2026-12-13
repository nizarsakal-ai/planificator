import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { assertCronBearerAuth } from "@/lib/cron/assert-cron-bearer-auth"
import {
  isResidencePermitPurgeEnabled, purgeExpiredResidencePermits, type ResidencePermitDb, type ResidencePermitFileEraser,
} from "@/lib/hr-documents/residence-permit-retention"
import { createDriveResidencePermitEraser } from "@/lib/hr-documents/residence-permit-drive"

export const maxDuration = 60

// RGPD : une fois par jour, efface les titres de séjour des salariés partis depuis plus de 5 ans (fichier sur le Drive RH,
// lignes en base, échéances, champs de la fiche préremplie). Protégé par CRON_SECRET ; sans RESIDENCE_PERMIT_PURGE_ENABLED="true",
// ne fait rien. Compteurs seulement dans les journaux.
export async function GET(
  req: Request,
  _context?: unknown,
  deps: { db: ResidencePermitDb; eraseFile?: ResidencePermitFileEraser; env?: Record<string, string | undefined> } = { db: prisma }
) {
  const unauthorized = assertCronBearerAuth(req)
  if (unauthorized) return unauthorized
  const headers = { "Cache-Control": "private, no-store" }
  if (!isResidencePermitPurgeEnabled(deps.env)) {
    console.info("[titres-sejour][retention] désactivé")
    return NextResponse.json({ status: "SKIPPED", reason: "DISABLED" }, { headers })
  }
  try {
    const summary = await purgeExpiredResidencePermits(deps.db, deps.eraseFile ?? createDriveResidencePermitEraser(prisma))
    console.info("[titres-sejour][retention] terminé", summary)
    return NextResponse.json({ status: "SUCCESS", ...summary }, { headers })
  } catch (error) {
    console.error("[titres-sejour][retention] échec", { name: error instanceof Error ? error.name : typeof error })
    return NextResponse.json({ code: "SERVER_ERROR" }, { status: 500, headers })
  }
}
