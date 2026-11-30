"use client"

import { useEffect, useRef } from "react"
import { animate, useInView, useReducedMotion } from "motion/react"
import { cn } from "@/lib/utils"

/**
 * Animations du tableau de bord : apparition des blocs l'un après l'autre (CSS) et chiffres qui comptent jusqu'à leur
 * valeur (bibliothèque Motion). Le contenu est rendu par le serveur ; seule l'entrée est animée. Avec « réduire les
 * animations », tout s'affiche directement.
 */

const EASE = [0.2, 0.8, 0.2, 1] as const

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

/** Nombre entier qui compte de 0 à sa valeur quand il devient visible ; le rendu serveur affiche déjà la valeur. */
export function CountUp({ value, className }: { value: number; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null)
  const inView = useInView(ref, { once: true })
  const reduce = useReducedMotion()
  useEffect(() => {
    const node = ref.current
    if (!node || !inView || reduce || value <= 0) return
    const format = new Intl.NumberFormat("fr-FR")
    const controls = animate(0, value, {
      duration: Math.min(1.4, 0.6 + value / 400),
      ease: EASE,
      onUpdate: (latest) => { node.textContent = format.format(Math.round(latest)) },
    })
    return () => controls.stop()
  }, [inView, reduce, value])
  return <span ref={ref} className={className}>{new Intl.NumberFormat("fr-FR").format(value)}</span>
}
