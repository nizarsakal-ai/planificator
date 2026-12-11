import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { assertCronBearerAuth } from "@/lib/cron/assert-cron-bearer-auth"
import { serverNow } from "@/lib/billing/clock"
import { isHrComfortEnabled } from "@/lib/hr-hours/hr-comfort-feature-flag"
import { runDeadlineReminders, type ReminderMailer } from "@/lib/hr-hours/comfort.service"
import { reminderEmail } from "@/lib/hr-hours/comfort.core"
import { isHrDeadlineEmailEnabled } from "@/lib/hr-hours/hr-deadline-email-feature-flag"

// Heures RH, lot 5 — rappels internes des échéances des salariés (30 jours, 7 jours, jour J), une fois par administrateur.
// Protégé par CRON_SECRET ; muet (404) tant que le lot est éteint. Planifié chaque jour dans vercel.json.
// Lot 11 : un courrier double chaque nouvelle notification si HR_DEADLINE_EMAIL_ENABLED="true" (éteint par défaut).
// Le module d'e-mail est chargé à la demande : il exige sa clé dès l'import, absente tant que le courrier est éteint.
export const dynamic = "force-dynamic"
const HEADERS = { "Cache-Control": "private, no-store" }

export async function GET(req: Request) {
  const unauthorized = assertCronBearerAuth(req)
  if (unauthorized) return unauthorized
  if (!isHrComfortEnabled()) return NextResponse.json({ code: "FEATURE_DISABLED" }, { status: 404, headers: HEADERS })
  try {
    const appUrl = process.env.NEXTAUTH_URL ?? "http://localhost:3000"
    const mailer: ReminderMailer | undefined = isHrDeadlineEmailEnabled()
      ? async ({ to, texts, documentTitle }) => (await import("@/lib/email")).sendDeadlineReminderEmail({ to, ...reminderEmail(texts, documentTitle, appUrl) })
      : undefined
    return NextResponse.json(await runDeadlineReminders(prisma, serverNow(), mailer), { headers: HEADERS })
  } catch (error) {
    console.error("[heures-rh][echeances] rappels en échec", { name: error instanceof Error ? error.name : typeof error })
    return NextResponse.json({ code: "SERVER_ERROR" }, { status: 500, headers: HEADERS })
  }
}
