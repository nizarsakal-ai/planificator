// Heures RH, lot 6 : messagerie interne entre les salariés d'une même société. Désactivée par défaut : il faut
// HR_HOURS_ENABLED="true" (le module) ET HR_MESSAGING_ENABLED="true". Sans les deux : liens absents, pages 404, actions
// et lecture refusées.
import { isHrHoursEnabled } from "@/lib/hr-hours/hr-hours-feature-flag"
type Env = Record<string, string | undefined>
export const HR_MESSAGING_FLAG_NAME = "HR_MESSAGING_ENABLED"
export function isHrMessagingEnabled(env: Env = process.env): boolean {
  return isHrHoursEnabled(env) && env[HR_MESSAGING_FLAG_NAME] === "true"
}
