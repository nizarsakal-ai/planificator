import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { assertCronBearerAuth } from "@/lib/cron/assert-cron-bearer-auth"
import { serverNow } from "@/lib/billing/clock"
import { isHrComfortEnabled } from "@/lib/hr-hours/hr-comfort-feature-flag"
import { runDeadlineReminders } from "@/lib/hr-hours/comfort.service"

// Heures RH, lot 5 — rappels internes des échéances des salariés (30 jours, 7 jours, jour J), une fois par administrateur.
// Protégé par CRON_SECRET ; muet (404) tant que le lot est éteint. Planifié chaque jour dans vercel.json. Aucun e-mail.
export const dynamic = "force-dynamic"
const HEADERS = { "Cache-Control": "private, no-store" }

export async function GET(req: Request) {
  const unauthorized = assertCronBearerAuth(req)
  if (unauthorized) return unauthorized
  if (!isHrComfortEnabled()) return NextResponse.json({ code: "FEATURE_DISABLED" }, { status: 404, headers: HEADERS })
  try {
    return NextResponse.json(await runDeadlineReminders(prisma, serverNow()), { headers: HEADERS })
  } catch (error) {
    console.error("[heures-rh][echeances] rappels en échec", { name: error instanceof Error ? error.name : typeof error })
    return NextResponse.json({ code: "SERVER_ERROR" }, { status: 500, headers: HEADERS })
  }
}
