"use client"

import { motion } from "motion/react"
import { cn } from "@/lib/utils"

const EASE = [0.2, 0.8, 0.2, 1] as const

/** Bloc qui monte en fondu au chargement (délai en secondes) ; CSS, visible sans JavaScript. */
export function FadeUp({ children, delay = 0, className }: { children: React.ReactNode; delay?: number; className?: string }) {
  return <div className={cn("pf-fade-up", className)} style={{ animationDelay: `${delay}s` }}>{children}</div>
}

/** Bloc qui apparaît quand il entre à l'écran (une seule fois). */
export function InView({ children, delay = 0, className }: { children: React.ReactNode; delay?: number; className?: string }) {
  return (
    <motion.div
      className={className}
      initial={{ opacity: 0, y: 20 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.3 }}
      transition={{ duration: 0.6, delay, ease: EASE }}
    >
      {children}
    </motion.div>
  )
}
