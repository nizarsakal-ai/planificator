// Heures RH, lot 3 : pointage à plusieurs allers-retours, tablette partagée et validation des présences. Désactivé par
// défaut : il faut HR_HOURS_ENABLED="true" (le module) ET HR_ATTENDANCE_ENABLED="true" (ce lot). Sans les deux : onglets
// absents, pages 404 (dont /tablette), actions refusées, et l'écran de pointage garde son aller-retour unique.
import { isHrHoursEnabled } from "@/lib/hr-hours/hr-hours-feature-flag"
type Env = Record<string, string | undefined>
export const HR_ATTENDANCE_FLAG_NAME = "HR_ATTENDANCE_ENABLED"
export function isHrAttendanceEnabled(env: Env = process.env): boolean {
  return isHrHoursEnabled(env) && env[HR_ATTENDANCE_FLAG_NAME] === "true"
}
