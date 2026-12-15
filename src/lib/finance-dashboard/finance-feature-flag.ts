// Tableau de bord financier de l'accueil (onglets « Vue d'ensemble » enrichie et « Rapport financier »).
// Désactivé par défaut : sans FINANCE_DASHBOARD_ENABLED="true", l'accueil reste strictement identique (aucun onglet,
// aucune lecture de la facturation). Lecture seule des factures, devis, factures fournisseurs, chantiers et tâches.
type Env = Readonly<Record<string, string | undefined>>
export const FINANCE_DASHBOARD_FLAG_NAME = "FINANCE_DASHBOARD_ENABLED"
export function isFinanceDashboardEnabled(env: Env = process.env): boolean {
  return env[FINANCE_DASHBOARD_FLAG_NAME] === "true"
}
