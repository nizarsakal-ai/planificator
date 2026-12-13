/**
 * Range les séjours de la page Logements en trois blocs lisibles :
 * en cours, à venir (du plus proche au plus lointain), puis terminés et annulés
 * (du plus récent au plus ancien, repliés par défaut à l'écran).
 */
export type ListStatus = "UPCOMING" | "ACTIVE" | "COMPLETED" | "CANCELLED"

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
