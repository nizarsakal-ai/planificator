/**
 * Planificator Pilote, lot S3 : envoi du rapport mensuel aux administrateurs actifs des sociétés inscrites
 * (PILOT_REPORT_COMPANY_IDS). Une ligne BillingMailLog par destinataire (jamais le corps) ; un destinataire déjà servi
 * pour le mois (statut SENT) n'est jamais relancé. L'envoi réel passe par le même expéditeur que la facturation : sans
 * BILLING_MAIL_ENABLED=true, le courrier est seulement journalisé (SIMULATED). À appeler hors transaction.
 */
import type { PrismaClient } from "@prisma/client"
import { getBillingMailer, type BillingMailer } from "@/lib/billing/mail/mailer"
import { appBaseUrl } from "@/lib/billing/settings"
import { companySender, replyToAddress } from "@/lib/mail/sender"
import { missionOfMonth } from "@/lib/pilot-mission/mission.queries"
import { monthKey, parseMonth } from "@/lib/pilot-mission/mission.core"
import { monthlyReportMail, pilotReportCompanyIds, pilotReportSince, PILOT_REPORT_DOCUMENT_TYPE, PILOT_REPORT_MAIL_KIND, reportMonthOf } from "@/lib/pilot-mission/monthly-report.core"

export interface MonthlyReportSummary { month: string; companies: number; recipients: number; sent: number; simulated: number; failed: number; alreadySent: number; skipped: number }

export async function runMonthlyReports(db: PrismaClient, now: Date, env: Record<string, string | undefined> = process.env, mailer: BillingMailer = getBillingMailer(), loadMission: typeof missionOfMonth = missionOfMonth): Promise<MonthlyReportSummary> {
  const month = reportMonthOf(parseMonth(undefined, now))
  const key = monthKey(month)
  const summary: MonthlyReportSummary = { month: key, companies: 0, recipients: 0, sent: 0, simulated: 0, failed: 0, alreadySent: 0, skipped: 0 }
  const ids = pilotReportCompanyIds(env)
  if (ids.length === 0) return summary
  const since = pilotReportSince(env)
  const companies = await db.company.findMany({ where: { id: { in: ids }, active: true }, select: { id: true, name: true, email: true } })
  summary.skipped = ids.length - companies.length
  for (const c of companies) {
    summary.companies++
    const admins = await db.user.findMany({ where: { companyId: c.id, role: "ADMIN", active: true }, select: { email: true }, orderBy: { email: "asc" }, take: 10 })
    if (admins.length === 0) { summary.skipped++; continue }
    const view = await loadMission(db, c.id, month, now, env, since ? { backlogBefore: since } : {})
    const mail = monthlyReportMail(view, c.name, appBaseUrl())
    for (const { email } of admins) {
      summary.recipients++
      const already = await db.billingMailLog.findFirst({ where: { companyId: c.id, kind: PILOT_REPORT_MAIL_KIND, documentType: PILOT_REPORT_DOCUMENT_TYPE, documentId: key, to: email, status: "SENT" }, select: { id: true } })
      if (already) { summary.alreadySent++; continue }
      const r = await mailer.send({ to: email, subject: mail.subject, html: mail.html, text: mail.text, from: companySender("Planificator Pilote"), replyTo: replyToAddress(c.email) })
      await db.billingMailLog.create({ data: { companyId: c.id, kind: PILOT_REPORT_MAIL_KIND, to: email, subject: mail.subject, documentType: PILOT_REPORT_DOCUMENT_TYPE, documentId: key, status: r.status, providerId: r.providerId ?? null, error: r.error ?? null } })
      if (r.status === "SENT") summary.sent++
      else if (r.status === "SIMULATED") summary.simulated++
      else summary.failed++
    }
  }
  return summary
}
