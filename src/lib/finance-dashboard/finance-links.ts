/**
 * Liens du tableau de bord financier vers les listes existantes, filtrées comme le chiffre cliqué (pur, testable).
 * Paramètres repris tels que les pages les lisent : `/factures` (statut, retard, du, au) et `/devis` (statut, du, au),
 * dates au format AAAA-MM-JJ sur la date d'émission. Aucune donnée n'est passée dans l'URL hormis ces filtres.
 */
import type { MonthRange } from "@/lib/finance-dashboard/finance.core"

export type InvoiceLinkKind = "all" | "paid" | "upcoming" | "overdue"
export type QuoteLinkStatus = "SENT" | "ACCEPTED" | "REFUSED" | "EXPIRED"

/** Premier et dernier jour civils de la période (« 2026-01 » → « 2026-01-01 », « 2026-02 » → « 2026-02-28 »). */
export function periodDays(range: Pick<MonthRange, "firstMonth" | "lastMonth">): { du: string; au: string } {
  const [y, m] = range.lastMonth.split("-").map(Number)
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return { du: `${range.firstMonth}-01`, au: `${range.lastMonth}-${String(lastDay).padStart(2, "0")}` }
}

const STATUS_BY_KIND: Record<InvoiceLinkKind, string | null> = { all: null, paid: "PAID", upcoming: "SENT", overdue: null }

/** Factures émises sur la période, filtrées selon la part cliquée (payé, à venir, en retard). */
export function invoicesHref(kind: InvoiceLinkKind, range?: Pick<MonthRange, "firstMonth" | "lastMonth">): string {
  const q = new URLSearchParams()
  const statut = STATUS_BY_KIND[kind]
  if (statut) q.set("statut", statut)
  if (kind === "overdue") q.set("retard", "1")
  if (range) { const { du, au } = periodDays(range); q.set("du", du); q.set("au", au) }
  const s = q.toString()
  return s ? `/factures?${s}` : "/factures"
}

/** Devis émis sur la période, éventuellement d'un seul statut. */
export function quotesHref(status?: QuoteLinkStatus, range?: Pick<MonthRange, "firstMonth" | "lastMonth">): string {
  const q = new URLSearchParams()
  if (status) q.set("statut", status)
  if (range) { const { du, au } = periodDays(range); q.set("du", du); q.set("au", au) }
  const s = q.toString()
  return s ? `/devis?${s}` : "/devis"
}
