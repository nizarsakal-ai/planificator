/**
 * Range les séjours de la page Logements en trois blocs lisibles :
 * en cours, à venir (du plus proche au plus lointain), puis terminés et annulés
 * (du plus récent au plus ancien, repliés par défaut à l'écran).
 */
export type ListStatus = "UPCOMING" | "ACTIVE" | "COMPLETED" | "CANCELLED"

/** Statut calculé par la page Logements, sans mutation du séjour. */
export function stayDisplayStatus(stay: { startDate: Date; endDate: Date; status: ListStatus }, today: Date): ListStatus {
  if (stay.status === "CANCELLED") return "CANCELLED"
  if (today > stay.endDate) return "COMPLETED"
  return today >= stay.startDate ? "ACTIVE" : "UPCOMING"
}

export interface ListStay {
  startDate: Date
  endDate: Date
  statusDisplay: string
}

export interface GroupedStays<T extends ListStay> {
  active: T[]
  upcoming: T[]
  past: T[]
}

export function groupStaysForList<T extends ListStay>(stays: readonly T[]): GroupedStays<T> {
  const byStartAsc = (a: T, b: T) => a.startDate.getTime() - b.startDate.getTime()
  const byEndDesc = (a: T, b: T) =>
    b.endDate.getTime() - a.endDate.getTime() || b.startDate.getTime() - a.startDate.getTime()

  return {
    active: stays.filter((s) => s.statusDisplay === "ACTIVE").sort(byStartAsc),
    upcoming: stays.filter((s) => s.statusDisplay === "UPCOMING").sort(byStartAsc),
    past: stays
      .filter((s) => s.statusDisplay === "COMPLETED" || s.statusDisplay === "CANCELLED")
      .sort(byEndDesc),
  }
}

export interface StayForWorksites {
  id: string
  teamId: string
  start: string // AAAA-MM-JJ, arrivée
  end: string // AAAA-MM-JJ, départ (nuit non comprise)
}

export interface TeamWorkDay {
  teamId: string
  date: string
  worksiteId: string
  worksiteName: string
}

export interface StayWorksite {
  id: string
  name: string
  nights: number
}

const nextDay = (iso: string) => {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}

/**
 * Chantiers servis par chaque séjour : pour chaque nuit, le ou les chantiers de l'équipe ce jour-là
 * (même règle que le coût par chantier). Triés du plus de nuits au moins de nuits, puis par nom.
 * Un séjour sans aucun chantier ces nuits-là renvoie une liste vide.
 */
export function worksitesForStays(stays: readonly StayForWorksites[], days: readonly TeamWorkDay[]): Map<string, StayWorksite[]> {
  const byTeamDay = new Map<string, TeamWorkDay[]>()
  for (const d of days) {
    const key = `${d.teamId}|${d.date}`
    const list = byTeamDay.get(key) ?? []
    if (!list.some((x) => x.worksiteId === d.worksiteId)) list.push(d)
    byTeamDay.set(key, list)
  }
  const out = new Map<string, StayWorksite[]>()
  for (const s of stays) {
    const counts = new Map<string, StayWorksite>()
    const nights: string[] = []
    for (let d = s.start; d < s.end; d = nextDay(d)) nights.push(d)
    if (nights.length === 0) nights.push(s.start)
    for (const night of nights) {
      // Nuit d'arrivée la veille du chantier : comptée pour le chantier du lendemain (même règle que les coûts).
      for (const w of byTeamDay.get(`${s.teamId}|${night}`) ?? byTeamDay.get(`${s.teamId}|${nextDay(night)}`) ?? []) {
        const c = counts.get(w.worksiteId) ?? { id: w.worksiteId, name: w.worksiteName, nights: 0 }
        c.nights++
        counts.set(w.worksiteId, c)
      }
    }
    out.set(s.id, [...counts.values()].sort((a, b) => b.nights - a.nights || a.name.localeCompare(b.name, "fr")))
  }
  return out
}
