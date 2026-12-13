/**
 * Tableau de bord financier de l'accueil — calculs PURS (centimes BigInt, jours civils de Paris).
 *
 * Règle de base : une facture émise compte pour son montant NET (TTC moins les avoirs rattachés), à la date
 * d'ÉMISSION de la facture. Ce net se répartit EXACTEMENT en quatre parts dont la somme fait toujours le net :
 * - payé      : paiements enregistrés, plafonnés au net (un trop-perçu n'est pas compté) ;
 * - à venir   : reste dû dont l'échéance n'est pas passée (ou sans échéance) ;
 * - en retard : reste dû dont l'échéance est passée (jour de Paris strictement antérieur à aujourd'hui) ;
 * - à vérifier: facture importée dont le statut d'origine ne permet pas de savoir ce qui a été payé.
 * Ainsi « payé + à venir + en retard + à vérifier = facturé » : jamais de part supérieure à 100 %.
 *
 * Factures natives : pièces émises (`sentAt` renseigné) de nature facture ou acompte ; les avoirs émis sont déduits
 * de leur facture d'origine. Factures importées (historique d'un autre logiciel) : statut normalisé à l'import
 * (payée, émise, en retard, partiellement payée, inconnu) ; les annulées sont exclues ; un avoir importé rattaché à
 * une facture (importée ou native) est déduit de celle-ci, un avoir importé NON rattaché réduit le facturé de la
 * période à sa propre date d'émission (ligne distincte, il n'entre dans aucune des quatre parts).
 *
 * Dépenses : factures fournisseurs VALIDÉES, à leur date de facture. Marge = facturé HT − dépenses HT.
 * Devis : devis non brouillons, à leur date d'émission ; acceptés = acceptés ou convertis en facture.
 */
import { businessDay } from "@/lib/time/business-day"

const Z = BigInt(0)
const DAY = 86_400_000

export type Granularity = "mois" | "trimestre" | "total"
export type ImportedStatus = "ISSUED" | "PARTIALLY_PAID" | "PAID" | "OVERDUE" | "CANCELLED" | "UNKNOWN"
export type QuoteStatus = "DRAFT" | "SENT" | "ACCEPTED" | "REFUSED" | "EXPIRED" | "CONVERTED"

/** Facture ramenée à un format commun (native ou importée), avoirs rattachés déjà sommés. */
export interface ReceivableFact {
  key: string
  issueDate: Date
  dueDate: Date | null
  ttcCents: bigint
  htCents: bigint
  creditedTTCCents: bigint
  creditedHTCents: bigint
  /** Paiements connus ; `null` = inconnu (part « à vérifier »). */
  paidCents: bigint | null
  /** Statut d'origine « en retard » (import) : en retard même sans échéance connue. */
  forcedOverdue: boolean
}

export interface Split { paid: bigint; upcoming: bigint; overdue: bigint; unknown: bigint }
export const emptySplit = (): Split => ({ paid: Z, upcoming: Z, overdue: Z, unknown: Z })
export const splitTotal = (s: Split) => s.paid + s.upcoming + s.overdue + s.unknown

const max0 = (v: bigint) => (v < Z ? Z : v)
const minB = (a: bigint, b: bigint) => (a < b ? a : b)
const dayMs = (d: Date) => businessDay(d).getTime()

/** Montant net d'une facture (jamais négatif : un avoir ne rend pas une facture négative). */
export function netTTC(f: ReceivableFact): bigint { return max0(f.ttcCents - f.creditedTTCCents) }
export function netHT(f: ReceivableFact): bigint { return max0(f.htCents - f.creditedHTCents) }

/** Répartition exacte du net d'une facture en quatre parts, à la date `today` (jour de Paris). */
export function splitReceivable(f: ReceivableFact, today: Date): Split {
  const net = netTTC(f)
  const s = emptySplit()
  if (net === Z) return s
  if (f.paidCents === null) { s.unknown = net; return s }
  s.paid = minB(max0(f.paidCents), net)
  const rest = net - s.paid
  if (rest === Z) return s
  const late = f.forcedOverdue || (f.dueDate !== null && dayMs(f.dueDate) < dayMs(today))
  if (late) s.overdue = rest
  else s.upcoming = rest
  return s
}

/** Paiements connus d'une facture importée, d'après son statut normalisé ; `undefined` = facture exclue (annulée). */
export function importedPaidCents(status: ImportedStatus, ttcCents: bigint): bigint | null | undefined {
  switch (status) {
    case "CANCELLED": return undefined
    case "PAID": return ttcCents
    case "ISSUED": case "OVERDUE": return Z
    default: return null // PARTIALLY_PAID (montant payé inconnu) et UNKNOWN
  }
}

// ─── Périodes ────────────────────────────────────────────────────────────────

/** Période demi-ouverte [from, to) en jours de Paris, bornée au mois. */
export interface MonthRange { from: Date; to: Date; firstMonth: string; lastMonth: string }

const MONTH_RE = /^(20\d{2})-(0[1-9]|1[0-2])$/
export const MAX_RANGE_MONTHS = 36

function monthIndex(m: string): number { const [y, mo] = m.split("-").map(Number); return y * 12 + (mo - 1) }
function monthOfIndex(i: number): string { return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}` }

export function rangeOf(firstMonth: string, lastMonth: string): MonthRange {
  const a = monthIndex(firstMonth), b = monthIndex(lastMonth)
  return {
    from: new Date(Date.UTC(Math.floor(a / 12), a % 12, 1)),
    to: new Date(Date.UTC(Math.floor((b + 1) / 12), (b + 1) % 12, 1)),
    firstMonth, lastMonth,
  }
}

/** Année civile « AAAA » (par défaut l'année en cours, à Paris). Valeur invalide ⇒ année en cours. */
export function yearRange(param: string | null | undefined, now: Date): MonthRange {
  const current = businessDay(now).getUTCFullYear()
  const m = /^(20\d{2})$/.exec((param ?? "").trim())
  const y = m ? Number(m[1]) : current
  return rangeOf(`${y}-01`, `${y}-12`)
}

/**
 * Plage de mois « du »/« au » (AAAA-MM). Invalide, inversée ou plus longue que 36 mois ⇒ année en cours. Aucun
 * paramètre de l'URL n'est jamais interprété autrement que par ces motifs stricts.
 */
export function monthRangeFromParams(du: string | null | undefined, au: string | null | undefined, now: Date): MonthRange {
  const a = (du ?? "").trim(), b = (au ?? "").trim()
  if (MONTH_RE.test(a) && MONTH_RE.test(b)) {
    const ia = monthIndex(a), ib = monthIndex(b)
    if (ia <= ib && ib - ia < MAX_RANGE_MONTHS) return rangeOf(a, b)
  }
  return yearRange(null, now)
}

export function granularityFromParam(p: string | null | undefined): Granularity {
  return p === "trimestre" || p === "total" ? p : "mois"
}

export function inRange(d: Date, r: MonthRange): boolean {
  const t = dayMs(d)
  return t >= r.from.getTime() && t < r.to.getTime()
}

const MONTH_LABEL = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."]

/** Groupes de la période selon la granularité, dans l'ordre (série complète, groupes vides à zéro). */
export function bucketsOf(r: MonthRange, g: Granularity): { key: string; label: string }[] {
  if (g === "total") return [{ key: "total", label: "Total" }]
  const out: { key: string; label: string }[] = []
  const seen = new Set<string>()
  const multiYear = r.firstMonth.slice(0, 4) !== r.lastMonth.slice(0, 4)
  for (let i = monthIndex(r.firstMonth); i <= monthIndex(r.lastMonth); i++) {
    const m = monthOfIndex(i)
    const key = bucketKey(m, g)
    if (seen.has(key)) continue
    seen.add(key)
    const [y, mo] = m.split("-").map(Number)
    const label = g === "mois"
      ? `${MONTH_LABEL[mo - 1]}${multiYear ? ` ${String(y).slice(2)}` : ""}`
      : `T${Math.floor((mo - 1) / 3) + 1} ${y}`
    out.push({ key, label })
  }
  return out
}

function bucketKey(month: string, g: Granularity): string {
  if (g === "total") return "total"
  if (g === "mois") return month
  const [y, mo] = month.split("-").map(Number)
  return `${y}-T${Math.floor((mo - 1) / 3) + 1}`
}

export function bucketKeyOf(d: Date, g: Granularity): string {
  return bucketKey(businessDay(d).toISOString().slice(0, 7), g)
}

// ─── Indicateurs d'une période ───────────────────────────────────────────────

export interface QuoteFact { status: QuoteStatus; issueDate: Date; ttcCents: bigint }
export interface ExpenseFact { date: Date; htCents: bigint; ttcCents: bigint }
export interface UnlinkedCreditFact { issueDate: Date; ttcCents: bigint; htCents: bigint }

export interface FinanceFacts {
  receivables: ReceivableFact[]
  unlinkedCredits: UnlinkedCreditFact[]
  quotes: QuoteFact[]
  expenses: ExpenseFact[]
}

export interface QuoteCounts { total: number; pending: number; accepted: number; refused: number; expired: number }
const emptyQuoteCounts = (): QuoteCounts => ({ total: 0, pending: 0, accepted: 0, refused: 0, expired: 0 })

export interface FinanceReport {
  range: MonthRange
  granularity: Granularity
  /** Parts du facturé net des factures émises dans la période (somme = `billedTTC`). */
  split: Split
  billedTTC: bigint
  billedHT: bigint
  /** Avoirs rattachés aux factures de la période (déjà déduits de `billedTTC`). */
  creditsTTC: bigint
  /** Avoirs importés non rattachés, émis dans la période. */
  unlinkedCreditsTTC: bigint
  unlinkedCreditsHT: bigint
  /** Facturé net TTC après avoirs non rattachés. */
  revenueTTC: bigint
  revenueHT: bigint
  quotedTTC: bigint
  expensesHT: bigint
  expensesTTC: bigint
  marginHT: bigint
  series: ({ key: string; label: string } & Split)[]
  quotes: QuoteCounts
  quoteSeries: ({ key: string; label: string } & QuoteCounts)[]
}

export function computeFinanceReport(facts: FinanceFacts, range: MonthRange, granularity: Granularity, today: Date): FinanceReport {
  const buckets = bucketsOf(range, granularity)
  const series = new Map(buckets.map((b) => [b.key, { ...b, ...emptySplit() }]))
  const quoteSeries = new Map(buckets.map((b) => [b.key, { ...b, ...emptyQuoteCounts() }]))
  const split = emptySplit()
  let billedHT = Z, creditsTTC = Z

  for (const f of facts.receivables) {
    if (!inRange(f.issueDate, range)) continue
    const s = splitReceivable(f, today)
    split.paid += s.paid; split.upcoming += s.upcoming; split.overdue += s.overdue; split.unknown += s.unknown
    billedHT += netHT(f)
    creditsTTC += minB(f.creditedTTCCents, f.ttcCents)
    const row = series.get(bucketKeyOf(f.issueDate, granularity))
    if (row) { row.paid += s.paid; row.upcoming += s.upcoming; row.overdue += s.overdue; row.unknown += s.unknown }
  }

  let unlinkedCreditsTTC = Z, unlinkedCreditsHT = Z
  for (const c of facts.unlinkedCredits) {
    if (!inRange(c.issueDate, range)) continue
    unlinkedCreditsTTC += c.ttcCents
    unlinkedCreditsHT += c.htCents
  }

  const quotes = emptyQuoteCounts()
  let quotedTTC = Z
  for (const q of facts.quotes) {
    if (q.status === "DRAFT" || !inRange(q.issueDate, range)) continue
    quotedTTC += q.ttcCents
    const row = quoteSeries.get(bucketKeyOf(q.issueDate, granularity))
    for (const c of row ? [quotes, row] : [quotes]) {
      c.total++
      if (q.status === "SENT") c.pending++
      else if (q.status === "ACCEPTED" || q.status === "CONVERTED") c.accepted++
      else if (q.status === "REFUSED") c.refused++
      else if (q.status === "EXPIRED") c.expired++
    }
  }

  let expensesHT = Z, expensesTTC = Z
  for (const e of facts.expenses) {
    if (!inRange(e.date, range)) continue
    expensesHT += e.htCents
    expensesTTC += e.ttcCents
  }

  const billedTTC = splitTotal(split)
  const revenueHT = billedHT - unlinkedCreditsHT
  return {
    range, granularity, split, billedTTC, billedHT, creditsTTC, unlinkedCreditsTTC, unlinkedCreditsHT,
    revenueTTC: billedTTC - unlinkedCreditsTTC, revenueHT,
    quotedTTC, expensesHT, expensesTTC, marginHT: revenueHT - expensesHT,
    series: buckets.map((b) => series.get(b.key)!),
    quotes, quoteSeries: buckets.map((b) => quoteSeries.get(b.key)!),
  }
}

/** Part en points de base (10 000 = 100 %) ; `null` si le total est nul. */
export function shareBp(part: bigint, total: bigint): number | null {
  if (total <= Z) return null
  return Number((part * BigInt(10000)) / total)
}

/** Taux d'acceptation des devis décidés (acceptés / (acceptés + refusés + expirés)) en points de base. */
export function acceptanceBp(q: QuoteCounts): number | null {
  const decided = q.accepted + q.refused + q.expired
  return decided === 0 ? null : Math.floor((q.accepted * 10000) / decided)
}

/** Jour de Paris strictement antérieur à aujourd'hui ⇒ échu. */
export function isPastDay(d: Date | null, today: Date): boolean {
  return d !== null && dayMs(d) < dayMs(today)
}

export const startOfParisDay = (now: Date) => businessDay(now)
export const nextParisDay = (now: Date) => new Date(businessDay(now).getTime() + DAY)
