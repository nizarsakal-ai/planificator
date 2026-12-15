"use client"

import { MotionConfig } from "motion/react"

/**
 * Réglage commun des animations (bibliothèque Motion, ex-Framer Motion) : elles respectent le réglage « réduire les
 * animations » de l'appareil (`reducedMotion="user"` : mouvements remplacés par des fondus, aucune transformation).
 */
export function MotionProvider({ children }: { children: React.ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>
}
