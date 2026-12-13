"use client"

import { useCallback, useEffect, useId, useSyncExternalStore } from "react"
import { PictoClair, PictoNuit, PictoTerre } from "@/components/icons/pictogrammes"
import { cn } from "@/lib/utils"
import {
  APPEARANCE_CHOICES, APPEARANCE_EVENT, APPEARANCE_LABELS, DEFAULT_APPEARANCE,
  appearanceChoice, appearanceStorageKey, parseAppearance, resolvePalette, resolveTheme,
  type AppearancePreference,
} from "@/lib/appearance/appearance"

const DARK_QUERY = "(prefers-color-scheme: dark)"

function readPreference(key: string | null): AppearancePreference {
  if (!key) return DEFAULT_APPEARANCE
  try { return parseAppearance(window.localStorage.getItem(key)) } catch { return DEFAULT_APPEARANCE }
}

function applyTheme(preference: AppearancePreference) {
  const root = document.documentElement
  root.setAttribute("data-appearance", resolveTheme(preference, window.matchMedia(DARK_QUERY).matches))
  root.setAttribute("data-palette", resolvePalette(preference))
}

/**
 * Préférence d'apparence de l'utilisateur sur cet appareil (Clair, Nuit, Terre ou Système). Plusieurs instances (Sidebar, menu mobile) restent
 * synchronisées par l'événement `APPEARANCE_EVENT` (même onglet) et `storage` (autres onglets). En « Système », le
 * thème suit les changements du réglage de l'appareil.
 */
export function useAppearance(userId: string) {
  const key = appearanceStorageKey(userId)
  const subscribe = useCallback((onChange: () => void) => {
    const onStorage = (event: StorageEvent) => { if (event.key === key) onChange() }
    window.addEventListener(APPEARANCE_EVENT, onChange)
    window.addEventListener("storage", onStorage)
    return () => { window.removeEventListener(APPEARANCE_EVENT, onChange); window.removeEventListener("storage", onStorage) }
  }, [key])
  const preference = useSyncExternalStore(subscribe, () => readPreference(key), () => DEFAULT_APPEARANCE)

  useEffect(() => {
    applyTheme(preference)
    if (preference !== "system") return
    const media = window.matchMedia(DARK_QUERY)
    const onSystemChange = () => applyTheme("system")
    media.addEventListener("change", onSystemChange)
    return () => media.removeEventListener("change", onSystemChange)
  }, [preference])

  const setPreference = useCallback((next: AppearancePreference) => {
    if (!key) return
    try { window.localStorage.setItem(key, next) } catch { /* stockage indisponible : le choix vaut pour cette page */ }
    applyTheme(next)
    window.dispatchEvent(new Event(APPEARANCE_EVENT))
  }, [key])

  return { preference, setPreference }
}

/** Réglage sombre de l'appareil, suivi en direct (rendu serveur : clair). */
function useSystemDark() {
  const subscribe = useCallback((onChange: () => void) => {
    const media = window.matchMedia(DARK_QUERY)
    media.addEventListener("change", onChange)
    return () => media.removeEventListener("change", onChange)
  }, [])
  return useSyncExternalStore(subscribe, () => window.matchMedia(DARK_QUERY).matches, () => false)
}

const CHOICE_ICONS = { light: PictoClair, dark: PictoNuit, terre: PictoTerre } as const

/**
 * Bascule « Apparence » à trois positions : Clair, Nuit, Terre. Groupe de boutons radio natifs (flèches du clavier, un
 * seul arrêt de tabulation), nom accessible « Apparence ». Tant que l'utilisateur n'a rien choisi, la position reflète
 * le réglage de l'appareil (préférence « Système ») ; un clic enregistre un choix explicite. Charte graphique : boutons
 * accolés à plat, le choix en cours est rempli de la couleur pâle du thème, sans animation. Affichage seulement.
 */
export function AppearanceSwitcher({ userId, touch = false, compact = false }: { userId: string; touch?: boolean; compact?: boolean }) {
  const { preference, setPreference } = useAppearance(userId)
  const current = appearanceChoice(preference, useSystemDark())
  const id = useId()

  const options = (
    <div role="radiogroup" aria-labelledby={`${id}-label`} className={cn("overflow-hidden rounded-md border border-pf-line bg-pf-card", compact ? "inline-flex" : "grid grid-cols-3")}>
      {APPEARANCE_CHOICES.map((choice, index) => {
        const Icon = CHOICE_ICONS[choice]
        const checked = current === choice
        return (
          <label
            key={choice}
            title={APPEARANCE_LABELS[choice]}
            className={cn(
              "flex cursor-pointer items-center justify-center gap-1.5 text-[12.5px] font-semibold outline-none",
              "transition-colors duration-100 motion-reduce:transition-none has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-inset has-[:focus-visible]:ring-pf-primary/60",
              index > 0 && "border-l border-pf-line",
              compact ? "h-8 w-9" : touch ? "h-11 px-2" : "h-9 px-2",
              checked ? "bg-pf-primary-soft text-pf-primary-ink" : "text-pf-muted hover:bg-pf-primary/[0.06] hover:text-pf-ink",
            )}
          >
            <input
              type="radio"
              name={`${id}-apparence`}
              value={choice}
              checked={checked}
              onChange={() => setPreference(choice)}
              className="sr-only"
            />
            <Icon className="h-4 w-4 shrink-0" />
            <span className={compact ? "sr-only" : undefined}>{APPEARANCE_LABELS[choice]}</span>
          </label>
        )
      })}
    </div>
  )

  // Variante compacte (barre du haut) : trois pictogrammes seuls, libellés réservés aux lecteurs d'écran.
  if (compact) {
    return (
      <div>
        <p id={`${id}-label`} className="sr-only">Apparence</p>
        {options}
      </div>
    )
  }

  return (
    <div className="space-y-1.5">
      <p id={`${id}-label`} className="px-2.5 text-[12px] font-semibold text-pf-muted">Apparence</p>
      {options}
    </div>
  )
}
