// Heures RH, lot 5 : confort — disponibilités déclarées, créneau à remplacer avec suggestion, échéances des salariés et
// leurs rappels, import des salariés depuis Excel. Désactivé par défaut : il faut HR_HOURS_ENABLED="true" (le module) ET
// HR_COMFORT_ENABLED="true" (ce lot). Sans les deux : onglets absents, pages 404, actions refusées, tâche planifiée muette.
import { isHrHoursEnabled } from "@/lib/hr-hours/hr-hours-feature-flag"
type Env = Record<string, string | undefined>
export const HR_COMFORT_FLAG_NAME = "HR_COMFORT_ENABLED"
export function isHrComfortEnabled(env: Env = process.env): boolean {
  return isHrHoursEnabled(env) && env[HR_COMFORT_FLAG_NAME] === "true"
}
