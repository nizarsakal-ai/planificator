/**
 * SEO : source unique de l'adresse publique du site et des textes de référencement.
 * Le domaine canonique est « www » : l'apex et galyaevents.fr y redirigent (308) côté Vercel.
 */
const DEFAULT_SITE_URL = "https://www.planificatorpro.fr"

/**
 * Origine publique du site. Une variable absente, vide ou mal formée retombe sur le domaine canonique : un `new URL`
 * invalide dans le layout racine ferait échouer le build de toutes les pages. `origin` retire slash final et chemin.
 */
export function resolveSiteUrl(raw: string | undefined = process.env.NEXT_PUBLIC_SITE_URL): string {
  try {
    const url = new URL(raw?.trim() || DEFAULT_SITE_URL)
    return url.protocol === "https:" || url.protocol === "http:" ? url.origin : DEFAULT_SITE_URL
  } catch {
    return DEFAULT_SITE_URL
  }
}

export const SITE_URL = resolveSiteUrl()

export const SITE_NAME = "Planificator Pro"

export const SITE_TITLE = "Planificator Pro — Planning d'équipes, de chantiers et de véhicules"

export const SITE_DESCRIPTION =
  "Planificator Pro réunit planning, équipes, hébergements, véhicules et documents dans un seul espace de travail, pour les entreprises de chantiers et d'interventions."

/**
 * Pages publiques et indexables (hors pages de connexion, qui restent en noindex).
 * Les pages légales sont publiques : elles figurent au plan du site.
 */
export const SITEMAP_PATHS = ["/", "/pilote", "/mentions-legales", "/confidentialite", "/cgu"] as const
