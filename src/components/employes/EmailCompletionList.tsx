import { suggestEmailCompletions } from "@/lib/employes/email-suggestions"

/**
 * Liste de complétion d'un champ e-mail employé : à relier au champ par `list={id}`.
 * Propose l'adresse en cours de saisie terminée par les domaines courants.
 */
export function EmailCompletionList({ id, value }: { id: string; value: string }) {
  return (
    <datalist id={id}>
      {suggestEmailCompletions(value).map((email) => <option key={email} value={email} />)}
    </datalist>
  )
}
