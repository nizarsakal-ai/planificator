// Heures RH, lot 1 : contrat du salarié, planning à l'heure et rapport d'heures. Désactivé par défaut :
// sans HR_HOURS_ENABLED="true", le module n'existe pas (menu absent, pages 404, actions et export refusés).
type Env = Record<string, string | undefined>
export const HR_HOURS_FLAG_NAME = "HR_HOURS_ENABLED"
export function isHrHoursEnabled(env: Env = process.env): boolean {
  return env[HR_HOURS_FLAG_NAME] === "true"
}
