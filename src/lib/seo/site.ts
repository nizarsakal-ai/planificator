/**
 * SEO : source unique de l'adresse publique du site et des textes de référencement.
 * Le domaine canonique est « www » : l'apex et galyaevents.fr y redirigent (308) côté Vercel.
 */
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL ?? "https://www.planificatorpro.fr").replace(/\/+$/, "")

export const SITE_NAME = "Planificator Pro"

export const SITE_TITLE = "Planificator Pro — Planning d'équipes, de chantiers et de véhicules"

export const SITE_DESCRIPTION =
  "Planificator Pro réunit planning, équipes, hébergements, véhicules et documents dans un seul espace de travail, pour les entreprises de chantiers et d'interventions."

/**
 * Pages publiques et indexables (hors pages de connexion, qui restent en noindex).
 * Les pages légales sont publiques : elles figurent au plan du site.
 */
export const SITEMAP_PATHS = ["/", "/mentions-legales", "/confidentialite", "/cgu"] as const
