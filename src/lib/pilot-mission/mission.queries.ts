/**
 * Planificator Pilote, lot S1 : lecture des faits de la « Mission du mois », bornée par `companyId` (session), en une
 * transaction en lecture répétable (instantané cohérent). LECTURE SEULE : aucune écriture, aucun appel extérieur (l'état
 * Super PDP est celui de la connexion enregistrée, sans interroger la plateforme).
 */
import { Prisma, type PrismaClient } from "@prisma/client"
import { decimalToCents } from "@/lib/billing/money"
import { findSuperPdpConnection, isConnected, readSuperPdpAppConfig } from "@/lib/billing/einvoice/superpdp-oauth"
import { isPayrollPrepEnabledForCompany } from "@/lib/payroll-prep/prepay-feature-flag"
import { businessDay } from "@/lib/time/business-day"
import { computeMission, DUE_SOON_DAYS, monthDays, queryWindow, type MissionFacts, type MissionMonth, type MissionOptions, type MissionView, type PdpState } from "@/lib/pilot-mission/mission.core"

const MAX_ROWS = 5000

export async function missionOfMonth(db: PrismaClient, companyId: string, m: MissionMonth, now: Date, env: Record<string, string | undefined> = process.env, opts: MissionOptions = {}): Promise<MissionView> {
  const w = queryWindow(m)
  const days = monthDays(m)
  const today = businessDay(now)
  const horizon = new Date(today.getTime() + DUE_SOON_DAYS * 86_400_000)
  const payrollEnabled = isPayrollPrepEnabledForCompany(companyId, env)
  const pdpConfigured = readSuperPdpAppConfig(env) !== null

  const facts = await db.$transaction(async (tx): Promise<MissionFacts> => {
    const invoices = await tx.invoice.findMany({
      where: {
        companyId,
        OR: [
          { status: "DRAFT" },
          { sentAt: w },
          { status: { in: ["SENT", "PARTIAL"] }, kind: { not: "CREDIT_NOTE" }, dueDate: { lt: new Date(today.getTime() + 86_400_000) } },
          { reminderDue30SentAt: w }, { reminderDue45SentAt: w }, { reminderDue60SentAt: w },
        ],
      },
      select: { id: true, kind: true, status: true, sentAt: true, dueDate: true, totalTTC: true, reminderDue30SentAt: true, reminderDue45SentAt: true, reminderDue60SentAt: true },
      take: MAX_ROWS,
    })
    const openIds = invoices.filter((i) => i.status === "SENT" || i.status === "PARTIAL").map((i) => i.id)
    const settledCents = new Map<string, bigint>()
    if (openIds.length > 0) {
      const paid = await tx.invoicePayment.groupBy({ by: ["invoiceId"], where: { companyId, invoiceId: { in: openIds } }, _sum: { amountCents: true } })
      for (const p of paid) settledCents.set(p.invoiceId, p._sum.amountCents ?? BigInt(0))
      const credits = await tx.invoice.findMany({ where: { companyId, creditedInvoiceId: { in: openIds }, kind: "CREDIT_NOTE", creditScope: "PARTIAL", status: { not: "CANCELLED" } }, select: { creditedInvoiceId: true, totalTTC: true } })
      for (const c of credits) if (c.creditedInvoiceId) settledCents.set(c.creditedInvoiceId, (settledCents.get(c.creditedInvoiceId) ?? BigInt(0)) + decimalToCents(c.totalTTC))
    }
    const payments = await tx.invoicePayment.findMany({ where: { companyId, paidAt: { gte: days.from, lt: days.to } }, select: { invoiceId: true, paidAt: true, amountCents: true }, take: MAX_ROWS })
    const invoiceMails = await tx.billingMailLog.findMany({ where: { companyId, kind: "INVOICE_SENT", status: "SENT", documentType: "Invoice", createdAt: w }, select: { documentId: true, createdAt: true }, take: MAX_ROWS })

    let pdp: PdpState = "UNAVAILABLE"
    if (pdpConfigured) pdp = isConnected(await findSuperPdpConnection(tx as unknown as Parameters<typeof findSuperPdpConnection>[0], companyId)) ? "CONNECTED" : "NOT_CONNECTED"

    const supplierInvoices = await tx.supplierInvoice.findMany({
      where: { companyId, OR: [{ createdAt: w }, { validatedAt: w }, { status: "PENDING" }, { status: "VALIDATED", paidAt: null, dueDate: { lt: today } }] },
      select: { status: true, createdAt: true, validatedAt: true, dueDate: true, paidAt: true },
      take: MAX_ROWS,
    })

    const hasImports = (await tx.bankStatementImport.count({ where: { companyId } })) > 0
    const transactions = hasImports
      ? await tx.bankTransaction.findMany({ where: { companyId, OR: [{ status: "PENDING" }, { status: "MATCHED", matchedAt: w }] }, select: { status: true, matchedAt: true, createdAt: true }, take: MAX_ROWS })
      : []

    const period = payrollEnabled ? await tx.payrollPeriod.findUnique({ where: { companyId_year_month: { companyId, year: m.year, month: m.month } }, select: { status: true } }) : null

    const deadlines = await tx.employeeDeadline.findMany({ where: { companyId, dueDate: { lt: horizon }, employee: { active: true } }, select: { dueDate: true }, take: MAX_ROWS })

    return {
      invoices: invoices.map((i) => ({ id: i.id, kind: i.kind, status: i.status, sentAt: i.sentAt, dueDate: i.dueDate, totalTTCCents: decimalToCents(i.totalTTC), reminders: [i.reminderDue30SentAt, i.reminderDue45SentAt, i.reminderDue60SentAt] })),
      payments,
      settledCents,
      invoiceMails,
      pdp,
      supplierInvoices,
      bank: { hasImports, transactions },
      payroll: { enabled: payrollEnabled, status: period?.status ?? null },
      deadlines,
    }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, maxWait: 5000, timeout: 20000 })

  return computeMission(facts, m, now, opts)
}
