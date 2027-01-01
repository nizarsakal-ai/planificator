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
