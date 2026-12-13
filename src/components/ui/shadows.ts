/**
 * Ombres de l'interface (charte graphique, docs/charte-graphique). Les surfaces posées (cartes, boutons, menu) sont à
 * plat : une bordure suffit à les détacher du fond. Seuls les éléments qui passent au-dessus de la page (menus
 * déroulants, fenêtres) portent une ombre, neutre et courte.
 * Les constantes restent des classes `shadow-*` complètes pour que `cn` (tailwind-merge) laisse une page les remplacer.
 */

/** Élément posé sur une surface (bouton contour, lien actif) : à plat. */
export const SHADOW_RAISED = "shadow-none"

/** Carte de contenu : à plat. */
export const SHADOW_CARD = "shadow-none"

/** Bouton plein : à plat. */
export const SHADOW_BUTTON = "shadow-none"

/** Repère du lien actif dans le menu : à plat. */
export const SHADOW_SLIDER = "shadow-none"

/** Menu déroulant, liste de choix. */
export const SHADOW_MENU = "shadow-[0_4px_12px_rgb(15_23_42/0.12)]"

/** Fenêtre de dialogue. */
export const SHADOW_DIALOG = "shadow-[0_12px_32px_rgb(15_23_42/0.18)]"
