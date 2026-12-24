/**
 * Planificator Pilote, lot S2 (23/12/2026) : « file de contrôle » de l'opérateur, toutes sociétés clientes confondues.
 * Calcul PUR : à partir des pièces existantes, liste ce qui demande un œil humain ; retire ce qui a déjà été marqué
 * « vérifié » dans le même état (`version`). Aucune pièce n'est modifiée par la file.
 */
import { BUSINESS_TIMEZONE, businessDay } from "@/lib/time/business-day"
import { formatEuro } from "@/lib/billing/money"

export const REVIEW_KINDS = ["SUPPLIER_INVOICE", "BANK_TRANSACTION", "INVOICE_DRAFT", "INVOICE_OVERDUE", "EMPLOYEE_DEADLINE"] as const
export type ReviewKind = (typeof REVIEW_KINDS)[number]

export const REVIEW_KIND_LABELS: Record<ReviewKind, string> = {
  SUPPLIER_INVOICE: "Facture fournisseur",
  BANK_TRANSACTION: "Banque",
  INVOICE_DRAFT: "Brouillon de facture",
  INVOICE_OVERDUE: "Facture impayée",
  EMPLOYEE_DEADLINE: "Salarié",
}

/** Seuils : une opération bancaire attend 3 jours, un brouillon 7 jours ; une facture passe en file 60 jours après l'échéance (relances terminées). */
export const BANK_GRACE_DAYS = 3
export const DRAFT_GRACE_DAYS = 7
export const OVERDUE_DAYS = 60

export interface ReviewFacts {
  companies: Map<string, string> // id → nom
  supplierInvoices: { id: string; companyId: string; supplierName: string; number: string; totalTTCCents: bigint; createdAt: Date }[]
  bankTransactions: { id: string; companyId: string; date: Date; label: string; amountCents: bigint }[]
  drafts: { id: string; companyId: string; number: string; clientName: string; createdAt: Date }[]
  overdue: { id: string; companyId: string; number: string; clientName: string; dueDate: Date; totalTTCCents: bigint }[]
  deadlines: { id: string; companyId: string; label: string; employeeName: string; dueDate: Date }[]
}

export interface ReviewItem {
  kind: ReviewKind
  companyId: string
  companyName: string
  targetId: string
  version: string
  label: string
  since: Date // jour civil depuis lequel l'élément attend
  days: number
  href: string
}

export const checkKey = (k: { companyId: string; kind: string; targetId: string; version: string }) => `${k.companyId}|${k.kind}|${k.targetId}|${k.version}`
const dayKey = (d: Date) => d.toISOString().slice(0, 10)
const DAY = 86_400_000
const dateFr = new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" })

/** Toute la file (non vérifiée), triée de la plus ancienne à la plus récente. */
export function buildReviewQueue(f: ReviewFacts, checked: ReadonlySet<string>, now: Date): ReviewItem[] {
  const today = businessDay(now, BUSINESS_TIMEZONE)
  const days = (d: Date) => Math.max(0, Math.round((today.getTime() - d.getTime()) / DAY))
  const company = (id: string) => f.companies.get(id) ?? "Société"
  const items: ReviewItem[] = []
  const push = (i: Omit<ReviewItem, "companyName" | "days">) => {
    if (!checked.has(checkKey(i))) items.push({ ...i, companyName: company(i.companyId), days: days(i.since) })
  }

  for (const s of f.supplierInvoices) {
    const since = businessDay(s.createdAt, BUSINESS_TIMEZONE)
    push({ kind: "SUPPLIER_INVOICE", companyId: s.companyId, targetId: s.id, version: "PENDING", since, href: `/factures-fournisseurs/${s.id}`,
      label: `Facture ${s.supplierName} n° ${s.number} (${formatEuro(s.totalTTCCents)} TTC) à vérifier avant validation` })
  }
  for (const t of f.bankTransactions) {
    if (days(t.date) < BANK_GRACE_DAYS) continue
    push({ kind: "BANK_TRANSACTION", companyId: t.companyId, targetId: t.id, version: "PENDING", since: t.date, href: "/comptabilite/banque",
      label: `Opération bancaire du ${dateFr.format(t.date)} de ${formatEuro(t.amountCents)} sans pièce (${t.label})` })
  }
  for (const d of f.drafts) {
    const since = businessDay(d.createdAt, BUSINESS_TIMEZONE)
    if (days(since) < DRAFT_GRACE_DAYS) continue
    push({ kind: "INVOICE_DRAFT", companyId: d.companyId, targetId: d.id, version: "DRAFT", since, href: `/factures/${d.id}`,
      label: `Brouillon de facture ${d.number} (${d.clientName}) non émis` })
  }
  for (const o of f.overdue) {
    const due = businessDay(o.dueDate, BUSINESS_TIMEZONE)
    if (days(due) < OVERDUE_DAYS) continue
    push({ kind: "INVOICE_OVERDUE", companyId: o.companyId, targetId: o.id, version: dayKey(due), since: due, href: `/factures/${o.id}`,
      label: `Facture ${o.number} (${o.clientName}, ${formatEuro(o.totalTTCCents)} TTC) impayée, relances terminées : appeler le client` })
  }
  for (const e of f.deadlines) {
    if (e.dueDate >= today) continue
    push({ kind: "EMPLOYEE_DEADLINE", companyId: e.companyId, targetId: e.id, version: dayKey(e.dueDate), since: e.dueDate, href: "/planning-horaire/echeances",
      label: `${e.employeeName} : « ${e.label} » dépassé depuis le ${dateFr.format(e.dueDate)}` })
  }
  return items.sort((a, b) => a.since.getTime() - b.since.getTime() || a.companyName.localeCompare(b.companyName, "fr") || a.targetId.localeCompare(b.targetId))
}

export interface ReviewFilter { companyId: string | null; kind: ReviewKind | null }

export function parseReviewFilter(params: Record<string, string | string[] | undefined>, companies: ReadonlyMap<string, string>): ReviewFilter {
  const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : null)
  const c = one(params.societe)
  const k = one(params.type)
  return {
    companyId: c && companies.has(c) ? c : null,
    kind: k && (REVIEW_KINDS as readonly string[]).includes(k) ? (k as ReviewKind) : null,
  }
}

export function filterQueue(items: readonly ReviewItem[], f: ReviewFilter): ReviewItem[] {
  return items.filter((i) => (!f.companyId || i.companyId === f.companyId) && (!f.kind || i.kind === f.kind))
}

/** Saisie d'un « vérifié » (formulaire) : champs bornés, type connu. */
export function parseCheckInput(raw: { companyId?: unknown; kind?: unknown; targetId?: unknown; version?: unknown }): { companyId: string; kind: ReviewKind; targetId: string; version: string } | null {
  const str = (v: unknown) => (typeof v === "string" && v.length > 0 && v.length <= 64 ? v : null)
  const companyId = str(raw.companyId), targetId = str(raw.targetId), version = str(raw.version)
  const kind = typeof raw.kind === "string" && (REVIEW_KINDS as readonly string[]).includes(raw.kind) ? (raw.kind as ReviewKind) : null
  return companyId && targetId && version && kind ? { companyId, kind, targetId, version } : null
}

/** Lot S7 : historique repris d'une société (pièces entrées avant le début du service), hors de la file. */
export interface BacklogRow { companyId: string; companyName: string; supplierInvoices: number; bankTransactions: number }

/** Sociétés qui ont un historique repris à traiter, la plus chargée d'abord. */
export function backlogByCompany(companies: ReadonlyMap<string, string>, invoices: ReadonlyMap<string, number>, transactions: ReadonlyMap<string, number>): BacklogRow[] {
  return [...companies]
    .map(([companyId, companyName]) => ({ companyId, companyName, supplierInvoices: invoices.get(companyId) ?? 0, bankTransactions: transactions.get(companyId) ?? 0 }))
    .filter((r) => r.supplierInvoices + r.bankTransactions > 0)
    .sort((a, b) => b.supplierInvoices + b.bankTransactions - (a.supplierInvoices + a.bankTransactions) || a.companyName.localeCompare(b.companyName, "fr"))
}
