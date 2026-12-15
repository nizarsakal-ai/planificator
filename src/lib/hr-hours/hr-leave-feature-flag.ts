// Heures RH, lot 2 : règles de congés, soldes calculés et ajustements. Désactivé par défaut : il faut HR_HOURS_ENABLED="true"
// (le module) ET HR_LEAVE_ENABLED="true" (ce lot). Sans les deux : onglets absents, pages 404, actions refusées, et les
// types RTT et repos compensateur ne sont proposés nulle part.
import { isHrHoursEnabled } from "@/lib/hr-hours/hr-hours-feature-flag"
type Env = Record<string, string | undefined>
export const HR_LEAVE_FLAG_NAME = "HR_LEAVE_ENABLED"
export function isHrLeaveEnabled(env: Env = process.env): boolean {
  return isHrHoursEnabled(env) && env[HR_LEAVE_FLAG_NAME] === "true"
}
