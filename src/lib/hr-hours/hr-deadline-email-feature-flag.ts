// Heures RH, lot 11 : courrier de rappel des échéances, en plus de la notification interne. Éteint par défaut : il faut le
// lot « confort » (HR_HOURS_ENABLED et HR_COMFORT_ENABLED) ET HR_DEADLINE_EMAIL_ENABLED="true". Sans cela, la tâche
// planifiée n'envoie aucun courrier et se comporte comme avant ce lot.
import { isHrComfortEnabled } from "@/lib/hr-hours/hr-comfort-feature-flag"
type Env = Record<string, string | undefined>
export const HR_DEADLINE_EMAIL_FLAG_NAME = "HR_DEADLINE_EMAIL_ENABLED"
export function isHrDeadlineEmailEnabled(env: Env = process.env): boolean {
  return isHrComfortEnabled(env) && env[HR_DEADLINE_EMAIL_FLAG_NAME] === "true"
}
