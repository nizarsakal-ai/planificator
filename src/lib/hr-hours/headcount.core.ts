/**
 * Heures RH, lot 9 : évolution des effectifs — règles PURES.
 *
 * Effectif d'un mois = salariés entrés au plus tard le dernier jour du mois et pas encore sortis ce jour-là. Le mois en
 * cours est arrêté à aujourd'hui. Dates en jours civils (minuit UTC).
 */
export interface HeadcountFact { entry: Date; exit: Date | null }
export interface HeadcountPoint { year: number; month: number; label: string; count: number }

const DAY = 86_400_000
const SHORT = new Intl.DateTimeFormat("fr-FR", { month: "short", timeZone: "UTC" })
const LONG = new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" })
export const headcountMonthName = (p: { year: number; month: number }) => LONG.format(new Date(Date.UTC(p.year, p.month - 1, 1)))

/** Les `months` derniers mois, du plus ancien au mois en cours (`today` en minuit UTC). */
export function headcountByMonth(today: Date, facts: readonly HeadcountFact[], months = 12): HeadcountPoint[] {
  const n = Math.min(Math.max(Math.trunc(months) || 12, 1), 36)
  const cur = today.getUTCFullYear() * 12 + today.getUTCMonth()
  const out: HeadcountPoint[] = []
  for (let i = n - 1; i >= 0; i--) {
    const idx = cur - i, year = Math.floor(idx / 12), month = (idx % 12) + 1
    const lastDay = Date.UTC(year, month, 1) - DAY
    const ref = Math.min(lastDay, today.getTime())
    let count = 0
    for (const f of facts) if (f.entry.getTime() <= ref && (f.exit === null || f.exit.getTime() > ref)) count++
    out.push({ year, month, label: SHORT.format(new Date(Date.UTC(year, month - 1, 1))).replace(".", ""), count })
  }
  return out
}

const dayOf = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
/**
 * Dates d'entrée et de sortie d'une fiche. Entrée : date d'embauche saisie, sinon début du premier contrat, sinon création
 * de la fiche. Sortie (fiche inactive seulement) : lendemain de la fin du dernier contrat s'ils sont tous terminés, sinon
 * date de la dernière modification de la fiche — estimation, faute de date de départ enregistrée.
 */
export function headcountFact(e: { active: boolean; hiredAt: Date | null; createdAt: Date; updatedAt: Date; contracts: readonly { startDate: Date; endDate: Date | null }[] }): HeadcountFact {
  const firstContract = e.contracts.reduce<Date | null>((min, c) => (min === null || c.startDate.getTime() < min.getTime() ? c.startDate : min), null)
  const entry = dayOf(e.hiredAt ?? firstContract ?? e.createdAt)
  if (e.active) return { entry, exit: null }
  const allEnded = e.contracts.length > 0 && e.contracts.every((c) => c.endDate !== null)
  const lastEnd = allEnded ? e.contracts.reduce<Date>((max, c) => ((c.endDate as Date).getTime() > max.getTime() ? (c.endDate as Date) : max), e.contracts[0].endDate as Date) : null
  const exit = lastEnd ? new Date(dayOf(lastEnd).getTime() + DAY) : dayOf(e.updatedAt)
  return { entry, exit: exit.getTime() < entry.getTime() ? entry : exit }
}
