/**
 * Apparence (Clair / Sombre / Terre, ou suivre l'appareil) — préférence d'affichage PAR UTILISATEUR, mémorisée sur
 * l'appareil (localStorage, clé suffixée par l'identifiant). Aucune donnée serveur, aucune migration : sans préférence
 * enregistrée ou en cas de valeur inconnue, l'application suit le réglage clair / sombre de l'appareil.
 * Le thème résolu est posé sur <html data-appearance="light|dark"> et la palette sur <html data-palette="violet|terre">
 * (« Terre » = palette terre et terracotta, toujours en clair). Voir globals.css pour les surfaces concernées.
 */

export type AppearancePreference = "light" | "dark" | "terre" | "system"
export type ResolvedTheme = "light" | "dark"
export type ResolvedPalette = "violet" | "terre"

export const APPEARANCE_PREFERENCES: readonly AppearancePreference[] = ["light", "dark", "terre", "system"]
export const DEFAULT_APPEARANCE: AppearancePreference = "system"
export const APPEARANCE_LABELS: Record<AppearancePreference, string> = { light: "Clair", dark: "Sombre", terre: "Terre", system: "Système" }
/** Choix proposés par la bascule « Apparence » (trois positions) ; « Système » reste la valeur sans choix explicite. */
export const APPEARANCE_CHOICES: readonly Exclude<AppearancePreference, "system">[] = ["light", "dark", "terre"]
/** Événement émis dans l'onglet courant quand la préférence change (synchronise Sidebar et menu mobile). */
export const APPEARANCE_EVENT = "planificator:appearance"

const STORAGE_PREFIX = "planificator:appearance:"

/** Clé de stockage propre à un utilisateur ; `null` sans identifiant (rien n'est lu ni écrit). */
export function appearanceStorageKey(userId: string | null | undefined): string | null {
  return userId ? `${STORAGE_PREFIX}${userId}` : null
}

/** Valeur stockée → préférence connue, sinon la valeur par défaut. */
export function parseAppearance(value: unknown): AppearancePreference {
  return APPEARANCE_PREFERENCES.includes(value as AppearancePreference) ? (value as AppearancePreference) : DEFAULT_APPEARANCE
}

export function resolveTheme(preference: AppearancePreference, prefersDark: boolean): ResolvedTheme {
  if (preference === "system") return prefersDark ? "dark" : "light"
  if (preference === "terre") return "light"
  return preference
}

/** Palette : « Terre » pour la préférence Terre, violet bleuté sinon. */
export function resolvePalette(preference: AppearancePreference): ResolvedPalette {
  return preference === "terre" ? "terre" : "violet"
}

/** Position de la bascule à trois choix : la préférence explicite, sinon le thème résolu de l'appareil. */
export function appearanceChoice(preference: AppearancePreference, prefersDark: boolean): Exclude<AppearancePreference, "system"> {
  return preference === "system" ? resolveTheme(preference, prefersDark) : preference
}

/**
 * Script exécuté dans <head> avant le premier rendu : pose `data-appearance` et `data-palette` selon la préférence enregistrée, pour
 * éviter un flash de thème. L'identifiant est sérialisé en JSON avec `<` échappé (pas d'injection de balise possible).
 * Toute erreur (stockage bloqué, navigation privée) laisse le thème clair par défaut.
 */
export function appearanceBootScript(userId: string | null | undefined): string {
  const key = JSON.stringify(appearanceStorageKey(userId)).replace(/</g, "\\u003c")
  return `(function(){try{var k=${key},p=k?localStorage.getItem(k):null;if(p!=="light"&&p!=="dark"&&p!=="terre"&&p!=="system")p=${JSON.stringify(DEFAULT_APPEARANCE)};var d=p==="dark"||(p==="system"&&window.matchMedia("(prefers-color-scheme: dark)").matches),r=document.documentElement;r.setAttribute("data-appearance",d?"dark":"light");r.setAttribute("data-palette",p==="terre"?"terre":"violet")}catch(e){}})()`
}
