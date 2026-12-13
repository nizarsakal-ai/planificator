/** Résumé « logements » du tableau de bord : équipes sans logement à venir et séjours à vérifier. */
import { HOUSING_NEED_HORIZON_DAYS, type HousingNeedsResult } from "@/lib/housing/housing-needs"

export interface HousingDashboardSummary {
  teamsWithoutHousing: number
  staysToCheck: number
  horizonDays: number
}

/** Null quand il n'y a rien à signaler (le tableau de bord n'affiche alors rien). */
export function housingDashboardSummary(result: Pick<HousingNeedsResult, "needs" | "staysToCheck">): HousingDashboardSummary | null {
  const teamsWithoutHousing = new Set(result.needs.map((n) => n.teamId)).size
  const staysToCheck = result.staysToCheck.length
  if (teamsWithoutHousing === 0 && staysToCheck === 0) return null
  return { teamsWithoutHousing, staysToCheck, horizonDays: HOUSING_NEED_HORIZON_DAYS }
}

/** Phrase du bandeau, ex. « 2 équipes sans logement dans les 14 prochains jours · 1 séjour à vérifier ». */
export function housingDashboardText(s: HousingDashboardSummary): string {
  const parts: string[] = []
  if (s.teamsWithoutHousing > 0) {
    const n = s.teamsWithoutHousing
    parts.push(`${n} équipe${n > 1 ? "s" : ""} sans logement dans les ${s.horizonDays} prochains jours`)
  }
  if (s.staysToCheck > 0) {
    const n = s.staysToCheck
    parts.push(`${n} séjour${n > 1 ? "s" : ""} à vérifier`)
  }
  return parts.join(" · ")
}
