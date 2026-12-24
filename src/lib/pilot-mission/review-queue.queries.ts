/**
 * Planificator Pilote, lot S2 : lecture de la file de contrôle sur toutes les sociétés actives (réservé au
 * super-administrateur, vérifié par l'appelant) et enregistrement d'un « vérifié ». La seule écriture est l'ajout d'une
 * ligne dans `pilot_review_checks`, et seulement si l'élément est bien dans la file à cet instant.
 */
import type { PrismaClient } from "@prisma/client"
import { decimalToCents } from "@/lib/billing/money"
import { businessDay } from "@/lib/time/business-day"
import { backlogByCompany, buildReviewQueue, checkKey, type BacklogRow, type ReviewFacts, type ReviewItem, type ReviewKind } from "@/lib/pilot-mission/review-queue.core"
import { pilotReportSince } from "@/lib/pilot-mission/monthly-report.core"

const MAX_ROWS = 500
const DAY = 86_400_000

/**
 * Faits bruts ; `onlyCompanyId` restreint la lecture à une société (contrôle d'un « vérifié »).
 * Lot S7 : `since` (début du service, réglage PILOT_REPORT_SINCE) écarte l'historique repris : factures fournisseurs et
 * opérations bancaires entrées avant ce jour ne sont pas dans la file (elles sont comptées à part par `reviewBacklog`).
 */
export async function reviewFacts(db: PrismaClient, now: Date, onlyCompanyId?: string, since: Date | null = pilotReportSince()): Promise<ReviewFacts> {
  const today = businessDay(now)
  const companies = await db.company.findMany({ where: { active: true, ...(onlyCompanyId ? { id: onlyCompanyId } : {}) }, select: { id: true, name: true }, orderBy: { name: "asc" } })
  const ids = companies.map((c) => c.id)
  const scope = { companyId: { in: ids } }
  const entered = since ? { createdAt: { gte: since } } : {}
  const [supplierInvoices, bankTransactions, drafts, overdue, deadlines] = await Promise.all([
    db.supplierInvoice.findMany({ where: { ...scope, ...entered, status: "PENDING" }, select: { id: true, companyId: true, supplierName: true, number: true, totalTTCCents: true, createdAt: true }, orderBy: { createdAt: "asc" }, take: MAX_ROWS }),
    db.bankTransaction.findMany({ where: { ...scope, ...entered, status: "PENDING" }, select: { id: true, companyId: true, date: true, label: true, amountCents: true }, orderBy: { date: "asc" }, take: MAX_ROWS }),
    db.invoice.findMany({ where: { ...scope, status: "DRAFT" }, select: { id: true, companyId: true, number: true, createdAt: true, client: { select: { name: true } } }, orderBy: { createdAt: "asc" }, take: MAX_ROWS }),
    db.invoice.findMany({ where: { ...scope, status: { in: ["SENT", "PARTIAL"] }, kind: { not: "CREDIT_NOTE" }, dueDate: { lt: new Date(today.getTime() + DAY) } }, select: { id: true, companyId: true, number: true, dueDate: true, totalTTC: true, client: { select: { name: true } } }, orderBy: { dueDate: "asc" }, take: MAX_ROWS }),
    db.employeeDeadline.findMany({ where: { ...scope, dueDate: { lt: today }, employee: { active: true } }, select: { id: true, companyId: true, label: true, dueDate: true, employee: { select: { firstName: true, lastName: true } } }, orderBy: { dueDate: "asc" }, take: MAX_ROWS }),
  ])
  return {
    companies: new Map(companies.map((c) => [c.id, c.name])),
    supplierInvoices,
    bankTransactions,
    drafts: drafts.map((d) => ({ id: d.id, companyId: d.companyId, number: d.number, clientName: d.client.name, createdAt: d.createdAt })),
    overdue: overdue.flatMap((o) => (o.dueDate ? [{ id: o.id, companyId: o.companyId, number: o.number, clientName: o.client.name, dueDate: o.dueDate, totalTTCCents: decimalToCents(o.totalTTC) }] : [])),
    deadlines: deadlines.map((d) => ({ id: d.id, companyId: d.companyId, label: d.label, dueDate: d.dueDate, employeeName: `${d.employee.firstName} ${d.employee.lastName}` })),
  }
}

export async function checkedKeys(db: PrismaClient, companyIds: string[]): Promise<Set<string>> {
  const rows = await db.pilotReviewCheck.findMany({ where: { companyId: { in: companyIds } }, select: { companyId: true, kind: true, targetId: true, version: true } })
  return new Set(rows.map(checkKey))
}

export async function reviewQueue(db: PrismaClient, now: Date, onlyCompanyId?: string): Promise<{ items: ReviewItem[]; companies: Map<string, string> }> {
  const facts = await reviewFacts(db, now, onlyCompanyId)
  const checked = await checkedKeys(db, [...facts.companies.keys()])
  return { items: buildReviewQueue(facts, checked, now), companies: facts.companies }
}

/** Lot S7 : historique repris encore à traiter (entré avant `since`), par société active. Vide sans date de début. */
export async function reviewBacklog(db: PrismaClient, since: Date | null = pilotReportSince()): Promise<{ since: Date; rows: BacklogRow[] } | null> {
  if (!since) return null
  const companies = await db.company.findMany({ where: { active: true }, select: { id: true, name: true } })
  const scope = { companyId: { in: companies.map((c) => c.id) }, status: "PENDING" as const, createdAt: { lt: since } }
  const [invoices, transactions] = await Promise.all([
    db.supplierInvoice.groupBy({ by: ["companyId"], where: scope, _count: { _all: true } }),
    db.bankTransaction.groupBy({ by: ["companyId"], where: scope, _count: { _all: true } }),
  ])
  return {
    since,
    rows: backlogByCompany(
      new Map(companies.map((c) => [c.id, c.name])),
      new Map(invoices.map((r) => [r.companyId, r._count._all])),
      new Map(transactions.map((r) => [r.companyId, r._count._all])),
    ),
  }
}

export async function recentChecks(db: PrismaClient, limit = 30) {
  const rows = await db.pilotReviewCheck.findMany({ orderBy: { checkedAt: "desc" }, take: limit, select: { id: true, kind: true, checkedAt: true, checkedById: true, company: { select: { name: true } } } })
  const users = await db.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.checkedById))] } }, select: { id: true, name: true, email: true } })
  const who = new Map(users.map((u) => [u.id, u.name ?? u.email]))
  return rows.map((r) => ({ id: r.id, kind: r.kind, checkedAt: r.checkedAt, companyName: r.company.name, by: who.get(r.checkedById) ?? "?" }))
}

export type MarkResult = { ok: true } | { ok: false; message: string }

/** Ajoute un « vérifié » si l'élément est dans la file maintenant ; idempotent (déjà vérifié ⇒ succès). */
export async function markChecked(db: PrismaClient, input: { companyId: string; kind: ReviewKind; targetId: string; version: string }, userId: string, now: Date): Promise<MarkResult> {
  const { items } = await reviewQueue(db, now, input.companyId)
  const key = checkKey(input)
  if (!items.some((i) => checkKey(i) === key)) {
    const already = await db.pilotReviewCheck.findUnique({ where: { companyId_kind_targetId_version: input }, select: { id: true } })
    return already ? { ok: true } : { ok: false, message: "Cet élément n'est plus dans la file (déjà traité ou modifié)." }
  }
  try {
    await db.pilotReviewCheck.create({ data: { ...input, checkedById: userId } })
  } catch (e) {
    if (!(e && typeof e === "object" && "code" in e && (e as { code?: string }).code === "P2002")) throw e
  }
  return { ok: true }
}

/** Lot S6 : contrôles utiles au temps humain du mois (avec la veille du mois, pour mesurer l'écart du premier contrôle). */
export async function checksForHumanTime(db: PrismaClient, window: { gte: Date; lt: Date }) {
  return db.pilotReviewCheck.findMany({
    where: { checkedAt: { gte: window.gte, lt: window.lt } },
    orderBy: { checkedAt: "asc" },
    take: 20_000,
    select: { companyId: true, checkedById: true, checkedAt: true, company: { select: { name: true } } },
  })
}
