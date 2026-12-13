/**
 * Tableau de bord financier : lectures bornées par `companyId` (toujours issu de la session), en une transaction en
 * lecture répétable (instantané cohérent entre factures, avoirs, paiements et devis). LECTURE SEULE : aucune écriture,
 * aucun service de facturation modifié. Les calculs sont dans `finance.core.ts` (purs, testés).
 */
import { Prisma, type PrismaClient } from "@prisma/client"
import { decimalToCents } from "@/lib/billing/money"
import {
  computeFinanceReport, importedPaidCents, isPastDay, splitReceivable,
  type FinanceFacts, type FinanceReport, type Granularity, type ImportedStatus, type MonthRange, type ReceivableFact,
} from "@/lib/finance-dashboard/finance.core"

type Tx = Prisma.TransactionClient
const Z = BigInt(0)
const DAY = 86_400_000
const CHUNK = 500
const TX = { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, maxWait: 5000, timeout: 20000 } as const
const abs = (v: bigint) => (v < Z ? -v : v)

function chunks<T>(xs: T[]): T[][] {
  const out: T[][] = []
  for (let k = 0; k < xs.length; k += CHUNK) out.push(xs.slice(k, k + CHUNK))
  return out
}

/** Marge d'un jour de chaque côté : le filtrage exact par jour de Paris est fait par le calcul pur. */
const widen = (r: MonthRange) => ({ gte: new Date(r.from.getTime() - DAY), lt: new Date(r.to.getTime() + DAY) })

interface Credits { ttc: bigint; ht: bigint }
const addCredit = (m: Map<string, Credits>, id: string, ttc: bigint, ht: bigint) => {
  const c = m.get(id) ?? { ttc: Z, ht: Z }
  c.ttc += abs(ttc); c.ht += abs(ht)
  m.set(id, c)
}

/** Avoirs (natifs émis et importés non annulés) rattachés aux factures natives données. */
async function creditsOfNative(tx: Tx, companyId: string, ids: string[]): Promise<Map<string, Credits>> {
  const m = new Map<string, Credits>()
  for (const part of chunks(ids)) {
    const natives = await tx.invoice.groupBy({
      by: ["creditedInvoiceId"],
      where: { companyId, kind: "CREDIT_NOTE", sentAt: { not: null }, creditedInvoiceId: { in: part } },
      _sum: { totalTTC: true, totalHT: true },
    })
    for (const g of natives) if (g.creditedInvoiceId) addCredit(m, g.creditedInvoiceId, decimalToCents(g._sum.totalTTC), decimalToCents(g._sum.totalHT))
    const imported = await tx.importedInvoice.groupBy({
      by: ["creditedInvoiceId"],
      where: { companyId, kind: "CREDIT_NOTE", status: { not: "CANCELLED" }, creditedInvoiceId: { in: part } },
      _sum: { totalTTCCents: true, totalHTCents: true },
    })
    for (const g of imported) if (g.creditedInvoiceId) addCredit(m, g.creditedInvoiceId, g._sum.totalTTCCents ?? Z, g._sum.totalHTCents ?? Z)
  }
  return m
}

/** Avoirs importés non annulés rattachés aux factures importées données. */
async function creditsOfImported(tx: Tx, companyId: string, ids: string[]): Promise<Map<string, Credits>> {
  const m = new Map<string, Credits>()
  for (const part of chunks(ids)) {
    const rows = await tx.importedInvoice.groupBy({
      by: ["creditedImportedInvoiceId"],
      where: { companyId, kind: "CREDIT_NOTE", status: { not: "CANCELLED" }, creditedImportedInvoiceId: { in: part } },
      _sum: { totalTTCCents: true, totalHTCents: true },
    })
    for (const g of rows) if (g.creditedImportedInvoiceId) addCredit(m, g.creditedImportedInvoiceId, g._sum.totalTTCCents ?? Z, g._sum.totalHTCents ?? Z)
  }
  return m
}

async function paymentsOf(tx: Tx, companyId: string, ids: string[]): Promise<Map<string, bigint>> {
  const m = new Map<string, bigint>()
  for (const part of chunks(ids)) {
    const rows = await tx.invoicePayment.groupBy({ by: ["invoiceId"], where: { companyId, invoiceId: { in: part } }, _sum: { amountCents: true } })
    for (const g of rows) m.set(g.invoiceId, g._sum.amountCents ?? Z)
  }
  return m
}

interface NativeRow { id: string; issueDate: Date; dueDate: Date | null; totalTTC: Prisma.Decimal; totalHT: Prisma.Decimal }
interface ImportedRow { id: string; issueDate: Date; dueDate: Date | null; status: ImportedStatus; totalTTCCents: bigint; totalHTCents: bigint }

async function nativeFacts(tx: Tx, companyId: string, rows: NativeRow[]): Promise<Map<string, ReceivableFact>> {
  const ids = rows.map((r) => r.id)
  const credits = await creditsOfNative(tx, companyId, ids)
  const payments = await paymentsOf(tx, companyId, ids)
  const out = new Map<string, ReceivableFact>()
  for (const r of rows) {
    const c = credits.get(r.id)
    out.set(r.id, {
      key: `n:${r.id}`, issueDate: r.issueDate, dueDate: r.dueDate,
      ttcCents: decimalToCents(r.totalTTC), htCents: decimalToCents(r.totalHT),
      creditedTTCCents: c?.ttc ?? Z, creditedHTCents: c?.ht ?? Z,
      paidCents: payments.get(r.id) ?? Z, forcedOverdue: false,
    })
  }
  return out
}

async function importedFacts(tx: Tx, companyId: string, rows: ImportedRow[]): Promise<Map<string, ReceivableFact>> {
  const credits = await creditsOfImported(tx, companyId, rows.map((r) => r.id))
  const out = new Map<string, ReceivableFact>()
  for (const r of rows) {
    const ttc = abs(r.totalTTCCents)
    const paid = importedPaidCents(r.status, ttc)
    if (paid === undefined) continue
    const c = credits.get(r.id)
    out.set(r.id, {
      key: `i:${r.id}`, issueDate: r.issueDate, dueDate: r.dueDate,
      ttcCents: ttc, htCents: abs(r.totalHTCents),
      creditedTTCCents: c?.ttc ?? Z, creditedHTCents: c?.ht ?? Z,
      paidCents: paid, forcedOverdue: r.status === "OVERDUE",
    })
  }
  return out
}

const nativeSelect = { id: true, issueDate: true, dueDate: true, totalTTC: true, totalHT: true } as const
const importedSelect = { id: true, issueDate: true, dueDate: true, status: true, totalTTCCents: true, totalHTCents: true } as const

/** Indicateurs d'une période (onglet « Rapport financier » et graphique « Revenus » de la vue d'ensemble). */
export async function financeReport(db: PrismaClient, companyId: string, range: MonthRange, granularity: Granularity, today: Date): Promise<FinanceReport> {
  const issueDate = widen(range)
  const facts = await db.$transaction(async (tx): Promise<FinanceFacts> => {
    const natives = await tx.invoice.findMany({ where: { companyId, issueDate, sentAt: { not: null }, kind: { in: ["INVOICE", "DEPOSIT"] } }, select: nativeSelect })
    const imported = await tx.importedInvoice.findMany({ where: { companyId, issueDate, kind: "INVOICE", status: { not: "CANCELLED" } }, select: importedSelect })
    const unlinked = await tx.importedInvoice.findMany({
      where: { companyId, issueDate, kind: "CREDIT_NOTE", status: { not: "CANCELLED" }, creditedImportedInvoiceId: null, creditedInvoiceId: null },
      select: { issueDate: true, totalTTCCents: true, totalHTCents: true },
    })
    const quotes = await tx.quote.findMany({ where: { companyId, issueDate, status: { not: "DRAFT" } }, select: { status: true, issueDate: true, totalTTC: true } })
    const expenses = await tx.supplierInvoice.findMany({ where: { companyId, date: issueDate, status: "VALIDATED" }, select: { date: true, totalHTCents: true, totalTTCCents: true } })
    const receivables = [...(await nativeFacts(tx, companyId, natives)).values(), ...(await importedFacts(tx, companyId, imported as ImportedRow[])).values()]
    return {
      receivables,
      unlinkedCredits: unlinked.map((u) => ({ issueDate: u.issueDate, ttcCents: abs(u.totalTTCCents), htCents: abs(u.totalHTCents) })),
      quotes: quotes.map((q) => ({ status: q.status, issueDate: q.issueDate, ttcCents: decimalToCents(q.totalTTC) })),
      expenses: expenses.map((e) => ({ date: e.date, htCents: e.totalHTCents, ttcCents: e.totalTTCCents })),
    }
  }, TX)
  return computeFinanceReport(facts, range, granularity, today)
}

// ─── Listes « à ce jour » de la vue d'ensemble ───────────────────────────────

export interface UnpaidItem { key: string; href: string; number: string; clientName: string; issueDate: Date; dueDate: Date | null; remainingCents: bigint }
export interface UnpaidSummary { count: number; totalCents: bigint; latest: UnpaidItem[] }

/**
 * Factures EN RETARD à ce jour, toutes périodes : reste dû (net d'avoirs et de paiements) strictement positif et
 * échéance passée (ou statut importé « en retard »). Les 5 plus récentes par date d'émission, plus le total.
 */
export async function unpaidSummary(db: PrismaClient, companyId: string, today: Date, limit = 5): Promise<UnpaidSummary> {
  return db.$transaction(async (tx) => {
    const natives = await tx.invoice.findMany({
      where: { companyId, sentAt: { not: null }, kind: { in: ["INVOICE", "DEPOSIT"] }, status: { in: ["SENT", "PARTIAL"] }, dueDate: { lt: new Date(today.getTime() + DAY) } },
      select: { ...nativeSelect, number: true, client: { select: { name: true } } },
    })
    const imported = await tx.importedInvoice.findMany({
      where: { companyId, kind: "INVOICE", OR: [{ status: "OVERDUE" }, { status: "ISSUED", dueDate: { lt: new Date(today.getTime() + DAY) } }] },
      select: { ...importedSelect, number: true, client: { select: { name: true } } },
    })
    const nf = await nativeFacts(tx, companyId, natives)
    const imf = await importedFacts(tx, companyId, imported as (ImportedRow & { number: string; client: { name: string } })[])
    const items: UnpaidItem[] = []
    for (const r of natives) {
      const f = nf.get(r.id)
      if (!f) continue
      const s = splitReceivable(f, today)
      if (s.overdue > Z) items.push({ key: f.key, href: `/factures/${r.id}`, number: r.number, clientName: r.client.name, issueDate: r.issueDate, dueDate: r.dueDate, remainingCents: s.overdue })
    }
    for (const r of imported) {
      const f = imf.get(r.id)
      if (!f) continue
      const s = splitReceivable(f, today)
      if (s.overdue > Z) items.push({ key: f.key, href: `/factures/importees?q=${encodeURIComponent(r.number)}`, number: r.number, clientName: r.client.name, issueDate: r.issueDate, dueDate: r.dueDate, remainingCents: s.overdue })
    }
    items.sort((a, b) => b.issueDate.getTime() - a.issueDate.getTime() || a.number.localeCompare(b.number))
    return { count: items.length, totalCents: items.reduce((t, i) => t + i.remainingCents, Z), latest: items.slice(0, limit) }
  }, TX)
}

export interface PendingQuoteItem { id: string; number: string; clientName: string; issueDate: Date; ttcCents: bigint }
export interface PendingQuotes { count: number; totalCents: bigint; latest: PendingQuoteItem[] }

/** Devis envoyés sans réponse (statut « envoyé ») à ce jour. */
export async function pendingQuotes(db: PrismaClient, companyId: string, limit = 5): Promise<PendingQuotes> {
  const where = { companyId, status: "SENT" as const }
  const [agg, latest] = await Promise.all([
    db.quote.aggregate({ where, _count: { _all: true }, _sum: { totalTTC: true } }),
    db.quote.findMany({ where, orderBy: [{ issueDate: "desc" }, { number: "desc" }], take: limit, select: { id: true, number: true, issueDate: true, totalTTC: true, client: { select: { name: true } } } }),
  ])
  return {
    count: agg._count._all,
    totalCents: decimalToCents(agg._sum.totalTTC),
    latest: latest.map((q) => ({ id: q.id, number: q.number, clientName: q.client.name, issueDate: q.issueDate, ttcCents: decimalToCents(q.totalTTC) })),
  }
}

export interface WorksiteItem { id: string; name: string; address: string | null; startDate: Date | null; endDate: Date | null; late: boolean }
export interface ActiveWorksites { count: number; lateCount: number; latest: WorksiteItem[] }

/** Chantiers en cours ou prolongés ; « en retard » = date de fin passée. Les en retard d'abord, par date de fin. */
export async function activeWorksites(db: PrismaClient, companyId: string, today: Date, limit = 5): Promise<ActiveWorksites> {
  const rows = await db.worksite.findMany({
    where: { companyId, status: { in: ["IN_PROGRESS", "EXTENDED"] } },
    select: { id: true, name: true, address: true, startDate: true, endDate: true },
  })
  const items = rows.map((w) => ({ ...w, late: isPastDay(w.endDate, today) }))
  items.sort((a, b) => Number(b.late) - Number(a.late)
    || (a.endDate?.getTime() ?? Number.MAX_SAFE_INTEGER) - (b.endDate?.getTime() ?? Number.MAX_SAFE_INTEGER)
    || a.name.localeCompare(b.name))
  return { count: items.length, lateCount: items.filter((i) => i.late).length, latest: items.slice(0, limit) }
}

export interface LateTaskItem { id: string; title: string; dueDate: Date; assigneeName: string | null; worksiteName: string | null }
export interface LateTasks { count: number; latest: LateTaskItem[] }

/** Tâches non terminées dont l'échéance (jour de Paris) est passée ; les plus en retard d'abord. */
export async function lateTasks(db: PrismaClient, companyId: string, today: Date, now: Date, limit = 5): Promise<LateTasks> {
  const rows = await db.task.findMany({
    where: { companyId, status: { not: "DONE" }, dueDate: { not: null, lt: now } },
    orderBy: [{ dueDate: "asc" }, { id: "asc" }],
    select: { id: true, title: true, dueDate: true, assignee: { select: { firstName: true, lastName: true } }, worksite: { select: { name: true } } },
  })
  const late = rows.filter((t) => isPastDay(t.dueDate, today))
  return {
    count: late.length,
    latest: late.slice(0, limit).map((t) => ({
      id: t.id, title: t.title, dueDate: t.dueDate as Date,
      assigneeName: t.assignee ? `${t.assignee.firstName} ${t.assignee.lastName}`.trim() : null,
      worksiteName: t.worksite?.name ?? null,
    })),
  }
}

