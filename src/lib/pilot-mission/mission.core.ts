/**
 * Planificator Pilote, lot S1 (23/12/2026) : « Mission du mois » d'une société. Calcul PUR (aucune base, aucune horloge)
 * à partir de faits déjà enregistrés : factures clients, paiements, relances, factures fournisseurs, banque, pré-paie et
 * échéances des salariés. LECTURE SEULE : rien n'est écrit, rien n'est envoyé.
 * Mois en heure de Paris ; « en attente » et « en retard » sont des états à la date du jour (`today`, jour civil de Paris).
 */
import { BUSINESS_TIMEZONE, businessDay } from "@/lib/time/business-day"

export interface MissionMonth { year: number; month: number } // month : 1 à 12

export type ItemState = "DONE" | "PENDING" | "LATE" | "OK" | "NONE"

export interface MissionItem { key: string; label: string; state: ItemState; count: number; amountCents?: bigint; href: string }
export interface MissionSection { key: "invoices" | "collections" | "suppliers" | "bank" | "payroll"; title: string; items: MissionItem[] }
/** Historique repris (pièces entrées avant le début du service) : compté à part, jamais dans les rubriques ni les totaux. */
export interface MissionBacklog { since: Date; supplierInvoices: number; bankTransactions: number }
export interface MissionView { month: MissionMonth; label: string; sections: MissionSection[]; totals: { done: number; pending: number; late: number }; backlog?: MissionBacklog }
/** `backlogBefore` (jour civil, minuit UTC) : factures fournisseurs et opérations bancaires entrées avant ce jour = historique repris. */
export interface MissionOptions { backlogBefore?: Date }

export type PdpState = "UNAVAILABLE" | "CONNECTED" | "NOT_CONNECTED"

export interface MissionFacts {
  invoices: {
    id: string
    kind: "INVOICE" | "CREDIT_NOTE" | "DEPOSIT"
    status: "DRAFT" | "SENT" | "PAID" | "CANCELLED" | "PARTIAL"
    sentAt: Date | null
    dueDate: Date | null
    totalTTCCents: bigint
    reminders: (Date | null)[]
  }[]
  /** Paiements de factures (date-jour), y compris contre-passations (montants négatifs). */
  payments: { invoiceId: string; paidAt: Date; amountCents: bigint }[]
  /** Déjà réglé ou crédité (paiements + avoirs émis) par facture ouverte, pour le reste dû. */
  settledCents: Map<string, bigint>
  /** Envois par e-mail réussis d'une facture (journal des courriers de facturation). */
  invoiceMails: { documentId: string; createdAt: Date }[]
  pdp: PdpState
  supplierInvoices: { status: "PENDING" | "VALIDATED" | "REJECTED"; createdAt: Date; validatedAt: Date | null; dueDate: Date | null; paidAt: Date | null }[]
  bank: { hasImports: boolean; transactions: { status: "PENDING" | "MATCHED" | "IGNORED"; matchedAt: Date | null; createdAt: Date }[] }
  payroll: { enabled: boolean; status: "OPEN" | "CLOSED" | null }
  /** Échéances (pièces et documents) des salariés actifs, jusqu'à 30 jours après aujourd'hui. */
  deadlines: { dueDate: Date }[]
}

export const PAYROLL_DAY = 25
export const DUE_SOON_DAYS = 30

const MONTH_RE = /^(\d{4})-(\d{2})$/
const monthName = new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" })

/** Mois demandé (« AAAA-MM ») ou, à défaut ou s'il est invalide ou futur, le mois en cours à Paris. Au plus 36 mois en arrière. */
export function parseMonth(raw: unknown, now: Date): MissionMonth {
  const today = businessDay(now, BUSINESS_TIMEZONE)
  const current = { year: today.getUTCFullYear(), month: today.getUTCMonth() + 1 }
  const m = typeof raw === "string" ? MONTH_RE.exec(raw) : null
  if (!m) return current
  const year = Number(m[1]), month = Number(m[2])
  if (month < 1 || month > 12) return current
  const idx = (y: number, mo: number) => y * 12 + mo - 1
  const diff = idx(current.year, current.month) - idx(year, month)
  if (diff < 0 || diff > 36) return current
  return { year, month }
}

export const monthKey = (m: MissionMonth) => `${m.year}-${String(m.month).padStart(2, "0")}`
export function shiftMonth(m: MissionMonth, delta: number): MissionMonth {
  const d = new Date(Date.UTC(m.year, m.month - 1 + delta, 1))
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1 }
}
export function monthLabel(m: MissionMonth): string {
  const s = monthName.format(new Date(Date.UTC(m.year, m.month - 1, 1)))
  return s.charAt(0).toUpperCase() + s.slice(1)
}

/** Bornes du mois en jours civils (minuit UTC, convention des colonnes de date). */
export function monthDays(m: MissionMonth): { from: Date; to: Date } {
  return { from: new Date(Date.UTC(m.year, m.month - 1, 1)), to: new Date(Date.UTC(m.year, m.month, 1)) }
}

/** Fenêtre large d'instants pour la requête (un jour de marge de chaque côté) ; le filtrage exact est fait ici. */
export function queryWindow(m: MissionMonth): { gte: Date; lt: Date } {
  const { from, to } = monthDays(m)
  return { gte: new Date(from.getTime() - 86_400_000), lt: new Date(to.getTime() + 86_400_000) }
}

export function computeMission(f: MissionFacts, m: MissionMonth, now: Date, opts: MissionOptions = {}): MissionView {
  const { from, to } = monthDays(m)
  const today = businessDay(now, BUSINESS_TIMEZONE)
  const since = opts.backlogBefore
  const isBacklog = (createdAt: Date) => !!since && businessDay(createdAt, BUSINESS_TIMEZONE) < since
  const inMonth = (instant: Date | null) => {
    if (!instant) return false
    const d = businessDay(instant, BUSINESS_TIMEZONE)
    return d >= from && d < to
  }
  const dayInMonth = (d: Date | null) => !!d && d >= from && d < to
  const soon = new Date(today.getTime() + DUE_SOON_DAYS * 86_400_000)
  const isCurrent = today >= from && today < to

  // ── Factures clients ──
  const issued = f.invoices.filter((i) => i.kind !== "CREDIT_NOTE" && i.status !== "DRAFT" && inMonth(i.sentAt))
  const credits = f.invoices.filter((i) => i.kind === "CREDIT_NOTE" && i.status !== "DRAFT" && inMonth(i.sentAt))
  const drafts = f.invoices.filter((i) => i.status === "DRAFT")
  const mailed = new Set(f.invoiceMails.filter((x) => inMonth(x.createdAt)).map((x) => x.documentId))
  const invoiceItems: MissionItem[] = [
    pos("issued", issued.length, `${issued.length} facture${s(issued.length)} émise${s(issued.length)} ce mois-ci`, "Aucune facture émise ce mois-ci", "/factures", sumTtc(issued)),
    pos("mailed", mailed.size, `${mailed.size} facture${s(mailed.size)} envoyée${s(mailed.size)} par e-mail`, "Aucune facture envoyée par e-mail ce mois-ci", "/factures"),
  ]
  if (credits.length > 0) invoiceItems.push({ key: "credits", label: `${credits.length} avoir${s(credits.length)} émis`, state: "DONE", count: credits.length, amountCents: sumTtc(credits), href: "/factures/avoirs" })
  invoiceItems.push(todo("drafts", drafts.length, "PENDING", `${drafts.length} brouillon${s(drafts.length)} de facture à émettre`, "Aucun brouillon de facture en attente", "/factures"))
  if (f.pdp === "CONNECTED") invoiceItems.push({ key: "pdp", label: "Plateforme agréée (Super PDP) connectée", state: "OK", count: 0, href: "/factures/parametres" })
  if (f.pdp === "NOT_CONNECTED") invoiceItems.push({ key: "pdp", label: "Plateforme agréée (Super PDP) à connecter", state: "PENDING", count: 1, href: "/factures/parametres" })

  // ── Encaissements ──
  const pays = f.payments.filter((p) => dayInMonth(p.paidAt))
  const paidInvoices = new Set(pays.map((p) => p.invoiceId))
  const paidCents = pays.reduce((a, p) => a + p.amountCents, BigInt(0))
  const reminders = f.invoices.reduce((n, i) => n + i.reminders.filter((r) => inMonth(r)).length, 0)
  const overdue = f.invoices.filter((i) => i.kind !== "CREDIT_NOTE" && (i.status === "SENT" || i.status === "PARTIAL") && i.dueDate !== null && businessDay(i.dueDate, BUSINESS_TIMEZONE) < today)
  const overdueCents = overdue.reduce((a, i) => {
    const rest = i.totalTTCCents - (f.settledCents.get(i.id) ?? BigInt(0))
    return a + (rest > BigInt(0) ? rest : BigInt(0))
  }, BigInt(0))
  const collectionItems: MissionItem[] = [
    pos("paid", paidInvoices.size, `${paidInvoices.size} facture${s(paidInvoices.size)} encaissée${s(paidInvoices.size)}`, "Aucun encaissement ce mois-ci", "/factures", paidInvoices.size > 0 ? paidCents : undefined),
    pos("reminders", reminders, `${reminders} relance${s(reminders)} envoyée${s(reminders)} automatiquement`, "Aucune relance ce mois-ci", "/factures"),
    { ...todo("overdue", overdue.length, "LATE", `${overdue.length} facture${s(overdue.length)} échue${s(overdue.length)} non payée${s(overdue.length)} (à ce jour)`, "Aucune facture échue non payée", "/factures"), ...(overdue.length > 0 ? { amountCents: overdueCents } : {}) },
  ]

  // ── Factures fournisseurs ──
  const received = f.supplierInvoices.filter((x) => inMonth(x.createdAt) && !isBacklog(x.createdAt)).length
  const validated = f.supplierInvoices.filter((x) => inMonth(x.validatedAt)).length
  const toCheck = f.supplierInvoices.filter((x) => x.status === "PENDING" && !isBacklog(x.createdAt)).length
  const supplierBacklog = f.supplierInvoices.filter((x) => x.status === "PENDING" && isBacklog(x.createdAt)).length
  let bankBacklog = 0
  const toPayLate = f.supplierInvoices.filter((x) => x.status === "VALIDATED" && x.paidAt === null && x.dueDate !== null && x.dueDate < today).length
  const supplierItems: MissionItem[] = [
    pos("received", received, `${received} facture${s(received)} reçue${s(received)}`, "Aucune facture fournisseur reçue ce mois-ci", "/factures-fournisseurs"),
    pos("validated", validated, `${validated} facture${s(validated)} validée${s(validated)}`, "Aucune facture fournisseur validée ce mois-ci", "/factures-fournisseurs"),
    todo("toCheck", toCheck, "PENDING", `${toCheck} facture${s(toCheck)} à vérifier`, "Aucune facture fournisseur à vérifier", "/factures-fournisseurs"),
    todo("toPayLate", toPayLate, "LATE", `${toPayLate} facture${s(toPayLate)} validée${s(toPayLate)} à payer, échéance passée`, "Aucune facture fournisseur en retard de paiement", "/factures-fournisseurs"),
  ]

  const sections: MissionSection[] = [
    { key: "invoices", title: "Factures clients", items: invoiceItems },
    { key: "collections", title: "Encaissements", items: collectionItems },
    { key: "suppliers", title: "Factures fournisseurs", items: supplierItems },
  ]

  // ── Banque (seulement si un relevé a déjà été importé) ──
  if (f.bank.hasImports) {
    const matched = f.bank.transactions.filter((t) => t.status === "MATCHED" && inMonth(t.matchedAt)).length
    const unmatched = f.bank.transactions.filter((t) => t.status === "PENDING" && !isBacklog(t.createdAt)).length
    bankBacklog = f.bank.transactions.filter((t) => t.status === "PENDING" && isBacklog(t.createdAt)).length
    sections.push({ key: "bank", title: "Banque", items: [
      pos("matched", matched, `${matched} opération${s(matched)} rapprochée${s(matched)}`, "Aucune opération rapprochée ce mois-ci", "/comptabilite/banque"),
      todo("unmatched", unmatched, "PENDING", `${unmatched} opération${s(unmatched)} sans pièce`, "Toutes les opérations ont leur pièce", "/comptabilite/banque"),
    ] })
  }

  // ── Pré-paie et salariés ──
  const payrollItems: MissionItem[] = []
  if (f.payroll.enabled) {
    const label = monthLabel(m).toLowerCase()
    if (f.payroll.status === "CLOSED") payrollItems.push({ key: "payroll", label: `Pré-paie de ${label} clôturée`, state: "DONE", count: 1, href: "/pre-paie" })
    else {
      const deadline = new Date(Date.UTC(m.year, m.month - 1, PAYROLL_DAY))
      const late = today > deadline
      payrollItems.push({ key: "payroll", label: late ? `Pré-paie de ${label} non clôturée (date du ${PAYROLL_DAY} dépassée)` : `Pré-paie de ${label} à clôturer avant le ${PAYROLL_DAY}`, state: late ? "LATE" : "PENDING", count: 1, href: "/pre-paie" })
    }
  }
  const expired = f.deadlines.filter((d) => d.dueDate < today).length
  const expiring = f.deadlines.filter((d) => d.dueDate >= today && d.dueDate < soon).length
  payrollItems.push(
    todo("expired", expired, "LATE", `${expired} pièce${s(expired)} ou échéance${s(expired)} de salarié dépassée${s(expired)}`, "Aucune pièce de salarié expirée", "/planning-horaire/echeances"),
    todo("expiring", expiring, "PENDING", `${expiring} pièce${s(expiring)} ou échéance${s(expiring)} dans les ${DUE_SOON_DAYS} jours`, `Aucune échéance de salarié dans les ${DUE_SOON_DAYS} jours`, "/planning-horaire/echeances"),
  )
  sections.push({ key: "payroll", title: "Pré-paie et salariés", items: payrollItems })

  const totals = { done: 0, pending: 0, late: 0 }
  for (const sec of sections) for (const it of sec.items) {
    if (it.state === "DONE") totals.done += it.count
    else if (it.state === "PENDING") totals.pending += it.count
    else if (it.state === "LATE") totals.late += it.count
  }
  const backlog = since && supplierBacklog + bankBacklog > 0 ? { backlog: { since, supplierInvoices: supplierBacklog, bankTransactions: bankBacklog } } : {}
  return { month: m, label: isCurrent ? `${monthLabel(m)} (en cours)` : monthLabel(m), sections, totals, ...backlog }
}

const s = (n: number) => (n > 1 ? "s" : "")
const sumTtc = (rows: { totalTTCCents: bigint }[]) => rows.reduce((a, r) => a + r.totalTTCCents, BigInt(0))

/** Travail fait : compté s'il y en a, sinon ligne neutre. */
function pos(key: string, count: number, label: string, empty: string, href: string, amountCents?: bigint): MissionItem {
  return count > 0 ? { key, label, state: "DONE", count, href, ...(amountCents !== undefined ? { amountCents } : {}) } : { key, label: empty, state: "NONE", count: 0, href }
}

/** Reste à faire : en attente ou en retard s'il y en a, sinon « à jour ». */
function todo(key: string, count: number, state: "PENDING" | "LATE", label: string, empty: string, href: string): MissionItem {
  return count > 0 ? { key, label, state, count, href } : { key, label: empty, state: "OK", count: 0, href }
}
