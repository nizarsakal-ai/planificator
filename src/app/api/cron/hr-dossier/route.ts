import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { assertCronBearerAuth } from "@/lib/cron/assert-cron-bearer-auth"
import { getObjectStorage } from "@/lib/storage/object-storage"
import { archiveSignedContracts } from "@/lib/hr-documents/signed-contract-archive"
import { isEmptySummary, loadWeeklySummary, weeklySummaryHtml } from "@/lib/hr-documents/weekly-summary"
import { todayInParis } from "@/lib/hr-documents/dossier-today"
import { administrationRecipients } from "@/lib/notifications/notification-address"
import { OVH_HR_STORE } from "@/lib/hr-documents/ovh-drive"

// Dossier salarié, lot 3 — tous les jours : contrats signés rangés dans le dossier ; le lundi : résumé RH aux administrateurs.
// Protégé par CRON_SECRET ; muet (404) si les documents RH sont éteints. Aucune donnée personnelle journalisée.
export const dynamic = "force-dynamic"
export const maxDuration = 60

export async function GET(req: Request) {
  const unauthorized = assertCronBearerAuth(req)
  if (unauthorized) return unauthorized
  if (process.env.HR_DOCUMENTS_ENABLED !== "true") return NextResponse.json({ code: "FEATURE_DISABLED" }, { status: 404 })
  const result: { archived: number; skipped: number; summaries: number } = { archived: 0, skipped: 0, summaries: 0 }
  try {
    Object.assign(result, await archiveSignedContracts(prisma, { storage: getObjectStorage() }))
  } catch (error) {
    console.error("[hr-dossier] rangement des contrats en échec", { name: error instanceof Error ? error.name : typeof error })
  }
  const now = new Date()
  const weekday = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", weekday: "short" }).format(now)
  if (weekday === "Mon" && process.env.RESEND_API_KEY) {
    const appUrl = process.env.NEXTAUTH_URL ?? ""
    const { sendDeadlineReminderEmail } = await import("@/lib/email")
    const stores = await prisma.hrDocumentStore.findMany({ where: { accountEmail: OVH_HR_STORE }, select: { companyId: true, company: { select: { name: true } } } })
    for (const store of stores) {
      try {
        const summary = await loadWeeklySummary(prisma, store.companyId, todayInParis(now))
        if (isEmptySummary(summary)) continue
        const admins = await prisma.user.findMany({ where: { companyId: store.companyId, active: true, role: { in: ["ADMIN", "SUPER_ADMIN"] } }, select: { email: true } })
        const { subject, html } = weeklySummaryHtml(summary, store.company.name, appUrl)
        for (const to of await administrationRecipients(prisma, store.companyId, admins.map((a) => a.email))) {
          await sendDeadlineReminderEmail({ to, subject, html }).catch(() => undefined)
        }
        result.summaries++
      } catch (error) {
        console.error("[hr-dossier] résumé RH en échec", { name: error instanceof Error ? error.name : typeof error })
      }
    }
  }
  return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } })
}
