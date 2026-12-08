// Heures RH, lot 4 : paie préparée — détail des heures (normales, supplémentaires, nuit) et acomptes dans la pré-paie,
// export pour le logiciel de paie. Désactivé par défaut : il faut HR_HOURS_ENABLED="true" (le module) ET
// HR_PAYROLL_ENABLED="true" (ce lot). Sans les deux : onglet « Acomptes » absent, pages 404, actions refusées, et la
// pré-paie garde exactement son calcul d'origine. La pré-paie elle-même reste réservée à la société pilote.
import { isHrHoursEnabled } from "@/lib/hr-hours/hr-hours-feature-flag"
type Env = Record<string, string | undefined>
export const HR_PAYROLL_FLAG_NAME = "HR_PAYROLL_ENABLED"
export function isHrPayrollEnabled(env: Env = process.env): boolean {
  return isHrHoursEnabled(env) && env[HR_PAYROLL_FLAG_NAME] === "true"
}
