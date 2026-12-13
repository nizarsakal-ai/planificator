/**
 * Accès délégués par module — catalogue (logique pure, importable côté client comme côté serveur).
 *
 * Le SUPER_ADMIN coche, par fiche employé, les modules du tableau de bord auxquels la personne a accès. Une coche est une
 * habilitation COMPLÉMENTAIRE : elle ne change jamais le rôle de la fiche ni celui du compte.
 *
 * Deux natures de module :
 * - « elevation » : les pages et routes du module contrôlent le rôle ADMIN. Pour un compte EMPLOYEE ou TEAM_LEADER qui
 *   détient la coche, la session est présentée comme ADMIN sur les SEULES routes listées dans `routes` (voir
 *   module-session.ts). Partout ailleurs, le compte garde son rôle.
 * - « capability » : le module a déjà sa propre habilitation par personne (documents RH, dépôt de factures fournisseurs) ;
 *   la coche alimente cette habilitation, sans élévation de rôle.
 *
 * Ajouter un module = ajouter une entrée ici. Une route absente du catalogue n'est jamais élevée (repli fermé).
 */

export type ModuleCategoryId = "pilotage" | "terrain" | "planning" | "rh" | "commercial" | "finance" | "administration"

export interface ModuleDefinition {
  key: string
  label: string
  /** Ce que la coche ouvre, en une phrase courte affichée sous le libellé. */
  hint: string
  category: ModuleCategoryId
  /** Entrées du menu ADMIN ajoutées au menu de la personne (href exacts). */
  navHrefs: readonly string[]
  /** Préfixes de routes (pages et API) sur lesquels la session est élevée. Frontière de segment, le plus long gagne. */
  routes: readonly string[]
  /** `true` : habilitation propre au module, alimentée par la coche (aucune élévation hors de `routes`). */
  capability?: true
  /** `true` : un ADMIN (et le SUPER_ADMIN) détient déjà ce droit d'office ; la coche ne vaut que pour EMPLOYEE / TEAM_LEADER. */
  implicitForAdmins?: true
}

export const MODULE_CATEGORIES: readonly { id: ModuleCategoryId; label: string }[] = [
  { id: "pilotage", label: "Pilotage" },
  { id: "terrain", label: "Chantiers & terrain" },
  { id: "planning", label: "Planning" },
  { id: "rh", label: "Équipes & RH" },
  { id: "commercial", label: "Commercial" },
  { id: "finance", label: "Finance" },
  { id: "administration", label: "Administration" },
]

export const MODULE_DOCUMENTS_RH = "documents-rh"
export const MODULE_FACTURES_FOURNISSEURS = "factures-fournisseurs"
export const MODULE_COMPTABILITE = "comptabilite"
export const MODULE_VEHICULES = "vehicules"
export const MODULE_CONSULTATIONS = "consultations"
export const MODULE_EMPLOYES = "employes"
export const MODULE_TICKET_CARBURANT = "ticket-carburant"

export const MODULE_CATALOG: readonly ModuleDefinition[] = [
  // ── Pilotage ──
  { key: "tableau-de-bord", label: "Tableau de bord de direction", hint: "Chiffres et activité de toute l'entreprise.", category: "pilotage", navHrefs: ["/dashboard"], routes: ["/dashboard"] },
  { key: "rapports", label: "Rapports", hint: "Rapports de chantier et rapport mensuel.", category: "pilotage", navHrefs: ["/rapports"], routes: ["/rapports", "/api/pdf/rapport", "/api/pdf/mensuel"] },
  { key: "propositions", label: "Propositions", hint: "Propositions de l'assistant et journal.", category: "pilotage", navHrefs: ["/assistant"], routes: ["/assistant", "/api/assistant/propositions", "/api/assistant/journal"] },

  // ── Chantiers & terrain ──
  { key: "chantiers", label: "Chantiers", hint: "Tous les chantiers : création, affectations, documents.", category: "terrain", navHrefs: ["/chantiers"], routes: ["/chantiers", "/api/pdf/chantier", "/api/pdf/signature"] },
  { key: "photos-engins", label: "Photos engins (validation)", hint: "Relecture et validation des photos déposées.", category: "terrain", navHrefs: ["/photos-engins"], routes: ["/photos-engins", "/api/worksite-photos"] },
  { key: MODULE_VEHICULES, label: "Véhicules", hint: "Parc, documents, kilométrage, entretien, tournées.", category: "terrain", navHrefs: ["/vehicules"], routes: ["/vehicules", "/api/trucks", "/api/vehicle-documents"] },
  { key: MODULE_TICKET_CARBURANT, label: "Ticket carburant / péage", hint: "Photo des tickets de carburant et de péage, pour tous les véhicules actifs.", category: "terrain", navHrefs: ["/ticket-carburant"], routes: [], capability: true, implicitForAdmins: true },
  { key: "stock-achats", label: "Stock & achats", hint: "Stock, mouvements et bons de commande fournisseurs.", category: "terrain", navHrefs: ["/stock", "/achats"], routes: ["/stock", "/achats", "/api/pdf/bon-commande-fournisseur"] },
  { key: "materiel", label: "Matériel", hint: "Matériel, réservations et locations.", category: "terrain", navHrefs: ["/materiel"], routes: ["/materiel"] },
  { key: "logements", label: "Logements", hint: "Logements des équipes en déplacement.", category: "terrain", navHrefs: ["/logements"], routes: ["/logements"] },
  { key: "reserves", label: "Réserves", hint: "Réserves de chantier et procès-verbaux.", category: "terrain", navHrefs: ["/reserves"], routes: ["/reserves"] },
  { key: "imprimerie", label: "Imprimerie", hint: "Dossiers d'impression.", category: "terrain", navHrefs: ["/imprimerie"], routes: ["/imprimerie"] },

  // ── Planning ──
  { key: "planning", label: "Planning général", hint: "Planning, Gantt, calendrier et personnel de toute l'entreprise.", category: "planning", navHrefs: ["/planning", "/planning/gantt", "/planning/calendrier", "/planning/personnel"], routes: ["/planning", "/api/export/affectations"] },

  { key: "planning-horaire", label: "Planning horaire", hint: "Contrats, créneaux à l'heure et rapport d'heures.", category: "planning", navHrefs: ["/planning-horaire"], routes: ["/planning-horaire"] },

  // ── Équipes & RH ──
  { key: MODULE_EMPLOYES, label: "Employés", hint: "Fiches des employés : création, modification, accès.", category: "rh", navHrefs: ["/employes"], routes: ["/employes"] },
  { key: "equipes", label: "Équipes", hint: "Composition des équipes et chefs d'équipe.", category: "rh", navHrefs: ["/equipes"], routes: ["/equipes"] },
  { key: "absences", label: "Absences", hint: "Demandes d'absence de tous : validation et suivi.", category: "rh", navHrefs: ["/absences"], routes: ["/absences"] },
  { key: "pointages", label: "Pointages", hint: "Pointages de tous et feuilles de présence.", category: "rh", navHrefs: ["/pointages"], routes: ["/pointages", "/api/pdf/presence"] },
  { key: "notes-de-frais", label: "Notes de frais", hint: "Notes de frais de tous : validation et suivi.", category: "rh", navHrefs: ["/notes-de-frais"], routes: ["/notes-de-frais"] },
  { key: "pre-paie", label: "Pré-paie", hint: "Préparation de la paie et export.", category: "rh", navHrefs: ["/pre-paie"], routes: ["/pre-paie", "/api/pdf/paie"] },
  { key: MODULE_DOCUMENTS_RH, label: "Documents RH", hint: "Dossiers RH des salariés : lecture, dépôt, publication.", category: "rh", navHrefs: ["/rh/documents"], routes: [], capability: true },

  // ── Commercial ──
  { key: "clients", label: "Clients", hint: "Fiches clients et contacts.", category: "commercial", navHrefs: ["/clients"], routes: ["/clients"] },
  { key: MODULE_CONSULTATIONS, label: "Consultations", hint: "Demandes reçues par e-mail et brouillons de chantier.", category: "commercial", navHrefs: ["/consultations"], routes: ["/consultations", "/api/acquisition"] },
  { key: "pipeline-commercial", label: "Pipeline commercial", hint: "Opportunités commerciales et suivi.", category: "commercial", navHrefs: ["/crm/opportunites"], routes: ["/crm"] },
  { key: "bibliotheque", label: "Bibliothèque", hint: "Articles et prix de la bibliothèque.", category: "commercial", navHrefs: ["/articles"], routes: ["/articles"] },
  { key: "indicateurs-commerciaux", label: "Indicateurs commerciaux", hint: "Tableau des indicateurs de vente.", category: "commercial", navHrefs: ["/tableaux-de-bord"], routes: ["/tableaux-de-bord"] },
  { key: "marketing-boutique", label: "Marketing & boutique", hint: "Campagnes, boutique et commandes.", category: "commercial", navHrefs: ["/marketing", "/boutique"], routes: ["/marketing", "/boutique"] },

  // ── Finance ──
  { key: "devis", label: "Devis", hint: "Devis clients : création, envoi, signature.", category: "finance", navHrefs: ["/devis"], routes: ["/devis", "/api/pdf/devis"] },
  { key: "bons", label: "Bons de commande & de livraison", hint: "Bons de commande et bons de livraison clients.", category: "finance", navHrefs: ["/bons-de-commande", "/bons-de-livraison"], routes: ["/bons-de-commande", "/bons-de-livraison", "/api/pdf/bon-commande", "/api/pdf/bon-livraison"] },
  { key: "factures-clients", label: "Factures clients", hint: "Factures, avoirs, import et relances.", category: "finance", navHrefs: ["/factures", "/factures/avoirs"], routes: ["/factures", "/api/pdf/facture", "/api/pdf/apercu-design"] },
  { key: MODULE_FACTURES_FOURNISSEURS, label: "Factures fournisseurs", hint: "Dépôt avec lecture automatique, suivi et validation.", category: "finance", navHrefs: ["/comptabilite/fournisseurs"], routes: ["/comptabilite/fournisseurs"], capability: true },
  { key: MODULE_COMPTABILITE, label: "Comptabilité", hint: "Toute la comptabilité : écritures, banque, TVA, exports.", category: "finance", navHrefs: ["/comptabilite"], routes: ["/comptabilite"] },
  { key: "budgets", label: "Budgets", hint: "Budgets de chantier et suivi des écarts.", category: "finance", navHrefs: ["/budgets"], routes: ["/budgets"] },

  // ── Administration ──
  { key: "parametres", label: "Paramètres de l'entreprise", hint: "Réglages, logo et coordonnées de l'entreprise.", category: "administration", navHrefs: ["/parametres"], routes: ["/parametres", "/api/company/logo"] },
  { key: "automatisations", label: "Automatisations", hint: "Règles automatiques.", category: "administration", navHrefs: ["/automatisations"], routes: ["/automatisations"] },
  { key: "connecteurs", label: "Connecteurs", hint: "Connexions aux services externes.", category: "administration", navHrefs: ["/connecteurs"], routes: ["/connecteurs", "/api/connecteurs"] },
  { key: "studio-documents", label: "Document Studio", hint: "Modèles de documents et documents générés.", category: "administration", navHrefs: ["/studio-documents"], routes: ["/studio-documents"] },
]

const MODULE_BY_KEY = new Map(MODULE_CATALOG.map((m) => [m.key, m]))
export const MODULE_KEYS: readonly string[] = MODULE_CATALOG.map((m) => m.key)

export function moduleByKey(key: string): ModuleDefinition | undefined {
  return MODULE_BY_KEY.get(key)
}

/** Rôles de fiche qui peuvent recevoir une élévation par module. Un ADMIN a déjà tout ; un CLIENT n'a jamais rien. */
export const GRANTABLE_ROLES: readonly string[] = ["EMPLOYEE", "TEAM_LEADER"]

/**
 * Espace personnel : jamais élevé, même si un préfixe parent appartient à un module coché (« Mon planning » reste le
 * planning de la personne, pas le planning général).
 */
export const PERSONAL_ROUTES: readonly string[] = [
  "/planning/moi", "/planning/equipe", "/mes-absences", "/mes-notes-de-frais", "/pointage", "/mes-documents", "/profil",
  "/ticket-carburant", "/depot-factures-clients", "/factures-fournisseurs", "/onboarding", "/api/me", "/api/auth",
  "/api/hr-documents",
]

/** Garde uniquement des clés connues du catalogue, sans doublon, dans l'ordre du catalogue. */
export function sanitizeModuleKeys(input: unknown): string[] {
  if (!Array.isArray(input)) return []
  const wanted = new Set(input.filter((k): k is string => typeof k === "string"))
  return MODULE_KEYS.filter((k) => wanted.has(k))
}

/** Clés qu'une fiche de ce rôle peut détenir : tout pour EMPLOYEE / TEAM_LEADER, les seules habilitations propres pour ADMIN. */
export function grantableKeysForRole(role: string): string[] {
  if (GRANTABLE_ROLES.includes(role)) return [...MODULE_KEYS]
  if (role === "ADMIN") return MODULE_CATALOG.filter((m) => m.capability && m.routes.length === 0 && !m.implicitForAdmins).map((m) => m.key)
  return []
}

/** Chemin de route normalisé : groupes de routes « (…) » retirés, sans barre finale. */
export function normalizeRoute(route: string): string {
  const cleaned = route.split("/").filter((segment) => segment && !(segment.startsWith("(") && segment.endsWith(")"))).join("/")
  return "/" + cleaned
}

function matchesPrefix(route: string, prefix: string): boolean {
  return route === prefix || route.startsWith(prefix + "/")
}

export function isPersonalRoute(route: string): boolean {
  return PERSONAL_ROUTES.some((prefix) => matchesPrefix(route, prefix))
}

/**
 * Modules dont la route relève. Le module du préfixe le plus long est en tête ; les modules parents suivent (ex. :
 * « /comptabilite/fournisseurs » relève de « Factures fournisseurs » puis de « Comptabilité »). Vide si inconnue.
 */
export function modulesForRoute(rawRoute: string): string[] {
  const route = normalizeRoute(rawRoute)
  if (isPersonalRoute(route)) return []
  const hits: { key: string; length: number }[] = []
  for (const definition of MODULE_CATALOG) {
    for (const prefix of definition.routes) {
      if (matchesPrefix(route, prefix)) hits.push({ key: definition.key, length: prefix.length })
    }
  }
  hits.sort((a, b) => b.length - a.length)
  return [...new Set(hits.map((h) => h.key))]
}

/** La personne détient-elle une coche qui couvre cette route ? */
export function routeGranted(rawRoute: string | null | undefined, grants: readonly string[] | null | undefined): boolean {
  if (!rawRoute || !grants || grants.length === 0) return false
  return modulesForRoute(rawRoute).some((key) => grants.includes(key))
}

/** Champ de formulaire « moduleGrants » (liste JSON de clés) → clés du catalogue ; toute valeur invalide ⇒ liste vide. */
export function parseModuleKeysField(value: unknown): string[] {
  if (typeof value !== "string" || value.length > 10_000) return []
  try { return sanitizeModuleKeys(JSON.parse(value)) } catch { return [] }
}
