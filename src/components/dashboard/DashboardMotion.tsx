"use client"

import { cn } from "@/lib/utils"

/**
 * Enveloppes du tableau de bord conservées pour leurs appelants. Charte graphique : plus d'apparition en cascade ni de
 * chiffres qui défilent, le contenu rendu par le serveur est affiché tel quel.
 */

/**
 * Conteneur : ses blocs apparaissent en cascade. Animation CSS (aucune attente du JavaScript : le contenu rendu par le
 * serveur est visible tout de suite, même sur une connexion lente) ; coupée si l'appareil réduit les animations.
 */
export function RevealGroup({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("pf-reveal-group", className)}>{children}</div>
}

/** Bloc de la cascade (à placer directement dans un `RevealGroup`). */
export function Reveal({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={className}>{children}</div>
}

/** Nombre entier affiché d'emblée à sa valeur, au format français (charte : pas de chiffres qui défilent). */
export function CountUp({ value, className }: { value: number; className?: string }) {
  return <span className={className}>{new Intl.NumberFormat("fr-FR").format(value)}</span>
}
