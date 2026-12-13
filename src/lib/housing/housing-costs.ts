// Coûts des séjours et dates limites d'annulation gratuite (logique pure, sans base).
// Les dates de séjour sont des colonnes DATE : on les compare en jours UTC « AAAA-MM-JJ ».

/** Nombre de jours avant la date limite à partir duquel on prévient. */
export const CANCELLATION_WARNING_DAYS = 3

export type CostStay = {
  id: string
  teamName: string
  label: string
  startDate: Date
  endDate: Date
  cancelled: boolean
  totalPriceCents: number | null
  freeCancellationUntil: Date | null
}

export type CancellationDeadline = {
  id: string
  teamName: string
  label: string
  startDate: string
  until: string
  /** 0 = aujourd'hui est le dernier jour. */
  daysLeft: number
  totalPriceCents: number | null
}

export type HousingCostSummary = {
  /** Mois courant « AAAA-MM ». */
  month: string
  monthTotalCents: number
  monthStays: number
  monthStaysWithoutPrice: number
  upcomingTotalCents: number
  upcomingStays: number
  upcomingStaysWithoutPrice: number
  deadlines: CancellationDeadline[]
}

const DAY_MS = 86_400_000

export function dayKey(d: Date): string {
  return d.toISOString().slice(0, 10)
}

function dayNumber(key: string): number {
  return Math.round(Date.parse(`${key}T00:00:00Z`) / DAY_MS)
}

/** Nuits d'un séjour (départ exclu), au moins 1. */
export function stayNights(start: Date, end: Date): number {
  return Math.max(1, dayNumber(dayKey(end)) - dayNumber(dayKey(start)))
}

/**
 * Lit un montant en euros saisi à la main (« 312 », « 312,50 », « 1 250.5 € »).
 * Vide → null. Texte illisible ou négatif → undefined.
 */
export function parseEuroToCents(raw: string | null | undefined): number | null | undefined {
  const s = (raw ?? "").replace(/[\s  €]/g, "").replace(",", ".")
  if (s === "") return null
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return undefined
  const cents = Math.round(Number(s) * 100)
  return cents > 100_000_000 ? undefined : cents
}

const euroFormat = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" })

export function formatCents(cents: number): string {
  return euroFormat.format(cents / 100)
}

export function summarizeHousingCosts(stays: CostStay[], today: Date): HousingCostSummary {
  const todayKey = dayKey(today)
  const todayNum = dayNumber(todayKey)
  const month = todayKey.slice(0, 7)
  const summary: HousingCostSummary = {
    month,
    monthTotalCents: 0,
    monthStays: 0,
    monthStaysWithoutPrice: 0,
    upcomingTotalCents: 0,
    upcomingStays: 0,
    upcomingStaysWithoutPrice: 0,
    deadlines: [],
  }

  for (const s of stays) {
    if (s.cancelled) continue
    const startKey = dayKey(s.startDate)
    const price = s.totalPriceCents

    // Un séjour compte dans le mois où il commence.
    if (startKey.slice(0, 7) === month) {
      summary.monthStays++
      if (price == null) summary.monthStaysWithoutPrice++
      else summary.monthTotalCents += price
    }

    if (startKey > todayKey) {
      summary.upcomingStays++
      if (price == null) summary.upcomingStaysWithoutPrice++
      else summary.upcomingTotalCents += price

      if (s.freeCancellationUntil) {
        const until = dayKey(s.freeCancellationUntil)
        const daysLeft = dayNumber(until) - todayNum
        if (daysLeft >= 0 && daysLeft <= CANCELLATION_WARNING_DAYS) {
          summary.deadlines.push({
            id: s.id,
            teamName: s.teamName,
            label: s.label,
            startDate: startKey,
            until,
            daysLeft,
            totalPriceCents: price,
          })
        }
      }
    }
  }

  summary.deadlines.sort((a, b) => a.until.localeCompare(b.until) || a.teamName.localeCompare(b.teamName))
  return summary
}

export type PaidPriceSummary = {
  /** Séjours non annulés avec un prix saisi. */
  stays: number
  nights: number
  totalCents: number
  /** Prix moyen par nuit réellement payé (total / nuits), arrondi au centime. */
  perNightCents: number
}

/** Prix réellement payé pour un logement du carnet, sur ses séjours non annulés avec prix. Null s'il n'y en a aucun. */
export function paidPriceSummary(
  stays: { startDate: Date; endDate: Date; cancelled: boolean; totalPriceCents: number | null }[],
): PaidPriceSummary | null {
  const priced = stays.filter((s) => !s.cancelled && s.totalPriceCents != null)
  if (priced.length === 0) return null
  const nights = priced.reduce((n, s) => n + stayNights(s.startDate, s.endDate), 0)
  const totalCents = priced.reduce((t, s) => t + (s.totalPriceCents ?? 0), 0)
  return { stays: priced.length, nights, totalCents, perNightCents: Math.round(totalCents / nights) }
}
