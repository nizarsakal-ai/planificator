// Heures RH, lot 6 : relevés de pointeuse (numéros de badge et import du fichier de la pointeuse). Désactivé par défaut :
// il faut le pointage étendu du lot 3 (HR_HOURS_ENABLED et HR_ATTENDANCE_ENABLED) ET HR_BADGE_READER_ENABLED="true".
// Sans les trois : onglet absent, page 404, actions refusées.
import { isHrAttendanceEnabled } from "@/lib/hr-hours/hr-attendance-feature-flag"
type Env = Record<string, string | undefined>
export const HR_BADGE_READER_FLAG_NAME = "HR_BADGE_READER_ENABLED"
export function isHrBadgeReaderEnabled(env: Env = process.env): boolean {
  return isHrAttendanceEnabled(env) && env[HR_BADGE_READER_FLAG_NAME] === "true"
}
