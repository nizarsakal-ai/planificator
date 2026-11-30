"use client"

import { motion } from "motion/react"
import { cn } from "@/lib/utils"

const EASE = [0.2, 0.8, 0.2, 1] as const

/**
 * Titre de la page d'accueil : les mots apparaissent un par un, puis un trait de la couleur principale se dessine sous
 * le dernier mot. Animations CSS (visibles sans attendre le JavaScript), coupées si l'appareil réduit les animations.
 */
export function LandingTitle({ lead, underlined }: { lead: string; underlined: string }) {
  const words = lead.split(" ")
  return (
    <h1 className="font-display text-[44px] font-extrabold leading-[0.98] tracking-[-0.045em] text-pf-ink sm:text-[58px] lg:text-[72px]">
      {words.map((word, index) => (
        <span key={`${word}-${index}`} className="pf-word mr-[0.22em] inline-block" style={{ animationDelay: `${0.15 + index * 0.09}s` }}>
          {word}
        </span>
      ))}
      <span className="pf-word relative inline-block whitespace-nowrap" style={{ animationDelay: `${0.15 + words.length * 0.09}s` }}>
        {underlined}
        <svg viewBox="0 0 300 20" preserveAspectRatio="none" className="absolute -bottom-[0.2em] left-[-2%] h-[0.3em] w-[104%] overflow-visible" aria-hidden="true">
          <path d="M4 14 C 80 4, 200 4, 296 12" fill="none" strokeWidth="7" strokeLinecap="round" pathLength={100} className="pf-underline stroke-pf-primary" />
        </svg>
      </span>
    </h1>
  )
}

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

/** Aperçu de l'application : arrive en légère perspective, puis se redresse (CSS). */
export function TiltIn({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("pf-tilt-in", className)}>{children}</div>
}
