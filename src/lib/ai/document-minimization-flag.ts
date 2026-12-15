/**
 * Interrupteur de la minimisation des documents envoyés à l'IA (AITD §5) : actif seulement si
 * AI_DOCUMENT_MINIMIZATION_ENABLED vaut exactement « true ». Éteint par défaut, pour pouvoir comparer.
 * Fichier sans dépendance : importable partout sans charger les lecteurs PDF ni sharp.
 */
export function isAiDocumentMinimizationEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.AI_DOCUMENT_MINIMIZATION_ENABLED === "true"
}
