"use client"

import { useCallback, useEffect, useId, useSyncExternalStore } from "react"
import { motion } from "motion/react"
import { Leaf, Moon, Sun } from "lucide-react"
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
 * Préférence d'apparence de l'utilisateur sur cet appareil (Clair, Sombre, Terre ou Système). Plusieurs instances (Sidebar, menu mobile) restent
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

const CHOICE_ICONS = { light: Sun, dark: Moon, terre: Leaf } as const

/**
 * Bascule « Apparence » à trois positions (pied de la Sidebar et du menu mobile) : Clair, Sombre, Terre. Groupe de
 * boutons radio natifs (flèches du clavier, un seul arrêt de tabulation), nom accessible « Apparence ». Tant que
 * l'utilisateur n'a rien choisi, la position reflète le réglage de l'appareil (préférence « Système ») ; un clic
 * enregistre un choix explicite. Une pastille glisse sous le choix (Motion, coupée si l'appareil réduit les animations).
 * Affichage seulement.
 */
export function AppearanceSwitcher({ userId, touch = false }: { userId: string; touch?: boolean }) {
  const { preference, setPreference } = useAppearance(userId)
  const current = appearanceChoice(preference, useSystemDark())
  const id = useId()

  return (
    <div className="space-y-1.5">
      <p id={`${id}-label`} className="px-2.5 text-[12px] font-semibold text-pf-muted">Apparence</p>
      <div role="radiogroup" aria-labelledby={`${id}-label`} className="grid grid-cols-3 gap-0.5 rounded-[10px] border border-pf-line bg-pf-bg2 p-0.5">
        {APPEARANCE_CHOICES.map((choice) => {
          const Icon = CHOICE_ICONS[choice]
          const checked = current === choice
          return (
            <label
              key={choice}
              className={cn(
                "relative flex cursor-pointer flex-col items-center justify-center gap-0.5 rounded-[8px] text-[11.5px] font-medium outline-none",
                "transition-colors duration-200 motion-reduce:transition-none has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-pf-primary/60",
                touch ? "h-14" : "h-12",
                checked ? "text-pf-primary-ink" : "text-pf-muted hover:text-pf-ink",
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
              {checked && (
                <motion.span
                  layoutId={`${id}-pastille`}
                  aria-hidden="true"
                  className="absolute inset-0 rounded-[8px] border border-pf-line bg-pf-card"
                  transition={{ type: "spring", stiffness: 520, damping: 34 }}
                />
              )}
              <Icon className="relative h-4 w-4" aria-hidden="true" />
              <span className="relative">{APPEARANCE_LABELS[choice]}</span>
            </label>
          )
        })}
      </div>
    </div>
  )
}
