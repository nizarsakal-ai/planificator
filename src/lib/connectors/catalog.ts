/**
 * Centre de connecteurs : catalogue FERMÉ des services externes branchés POUR DE VRAI, en lecture seule.
 *
 * Décision du 05/12/2026 (demande de Nizar) : la simulation est retirée. Ne restent que les quatre services dotés d'une
 * vraie connexion (Google Agenda, Slack, Shopify, Mailchimp). Les connecteurs qui n'existaient qu'en données fictives
 * (Stripe, Meta Ads, Google Ads, Outlook, SharePoint, ChatGPT) sont sortis du catalogue ; l'Assistant IA, réel, garde sa
 * carte sur l'écran mais n'est pas un connecteur de ce catalogue.
 *
 * La base accepte toujours les dix clés d'origine (contraintes de la migration du lot F, inchangées) : les anciennes
 * lignes restent en place, simplement ignorées. Le catalogue ne contient aucun identifiant ni secret.
 */
export type ConnectorKey = "google_calendar" | "slack" | "shopify" | "mailchimp"
export type ConnectorCategory = "CALENDAR" | "MESSAGING" | "COMMERCE" | "MARKETING"

export interface ConnectorResource { key: string; label: string }
export interface ConnectorDefinition {
  key: ConnectorKey
  label: string
  category: ConnectorCategory
  description: string
  resources: readonly ConnectorResource[]
}

export const CATEGORY_LABEL: Record<ConnectorCategory, string> = {
  CALENDAR: "Agenda", MESSAGING: "Messagerie d'équipe", COMMERCE: "Boutique en ligne", MARKETING: "Courriel marketing",
}

export const CONNECTORS: readonly ConnectorDefinition[] = Object.freeze([
  { key: "google_calendar", label: "Google Agenda", category: "CALENDAR", description: "Événements de votre agenda principal (titre, début, fin, lieu).",
    resources: [{ key: "events", label: "Événements" }] },
  { key: "slack", label: "Slack", category: "MESSAGING", description: "Canaux publics de votre espace Slack. Aucun message lu, aucun envoi.",
    resources: [{ key: "channels", label: "Canaux" }] },
  { key: "shopify", label: "Shopify", category: "COMMERCE", description: "Commandes et clients de votre boutique en ligne.",
    resources: [{ key: "orders", label: "Commandes" }, { key: "customers", label: "Clients" }] },
  { key: "mailchimp", label: "Mailchimp", category: "MARKETING", description: "Contacts de votre audience et leurs consentements.",
    resources: [{ key: "contacts", label: "Contacts" }] },
] as const satisfies readonly ConnectorDefinition[])

export const CONNECTOR_KEYS: readonly ConnectorKey[] = CONNECTORS.map((c) => c.key)
export const isConnectorKey = (v: string): v is ConnectorKey => (CONNECTOR_KEYS as readonly string[]).includes(v)
export const connectorByKey = (k: ConnectorKey): ConnectorDefinition => CONNECTORS.find((c) => c.key === k)!

/** Préfixe des identifiants externes produits par l'ancienne simulation : ces éléments fictifs ne sont plus jamais affichés. */
export const LEGACY_FICTITIOUS_ID_PREFIX = "fictif-"
