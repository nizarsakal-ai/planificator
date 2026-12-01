/**
 * Suggestions de fin d'adresse e-mail pour les formulaires employé (création et modification).
 *
 * Aide à la saisie uniquement : le champ reste libre et la validation de l'adresse ne change pas.
 * Les domaines sont ceux des messageries personnelles courantes en France ; l'ordre est celui proposé.
 */
export const EMAIL_DOMAIN_SUGGESTIONS: readonly string[] = [
  "gmail.com",
  "yahoo.fr",
  "hotmail.fr",
  "hotmail.com",
  "outlook.fr",
  "outlook.com",
  "icloud.com",
  "orange.fr",
  "free.fr",
  "sfr.fr",
  "laposte.net",
] as const

/**
 * Adresses complètes à proposer pour la saisie en cours.
 *
 * - « jean.dupont »      → jean.dupont@gmail.com, jean.dupont@yahoo.fr, …
 * - « jean.dupont@ho »   → jean.dupont@hotmail.fr, jean.dupont@hotmail.com
 * - adresse déjà complète, domaine inconnu, saisie vide ou invalide → aucune proposition.
 */
export function suggestEmailCompletions(input: string): string[] {
  const value = input.trim()
  if (!value || /\s/.test(value)) return []

  const at = value.indexOf("@")
  if (at === -1) return EMAIL_DOMAIN_SUGGESTIONS.map((domain) => `${value}@${domain}`)

  const local = value.slice(0, at)
  const typedDomain = value.slice(at + 1).toLowerCase()
  if (!local || typedDomain.includes("@")) return []

  return EMAIL_DOMAIN_SUGGESTIONS
    .filter((domain) => domain.startsWith(typedDomain) && domain !== typedDomain)
    .map((domain) => `${local}@${domain}`)
}
