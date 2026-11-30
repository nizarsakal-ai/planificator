import { cn } from "@/lib/utils"

/**
 * Marque Planificator — deux feuilles : la grande dans la couleur principale (violet bleuté, terracotta en « Terre »),
 * la petite en vert d'eau. SVG inline, sans asset distant ; couleurs tirées des jetons `pf` (suivent l'Apparence).
 */
export function PlanificatorMark({ className, title }: { className?: string; title?: string }) {
  return (
    <svg
      viewBox="0 0 40 40"
      className={cn("h-8 w-8 shrink-0", className)}
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
    >
      <path d="M6 30C6 14 16 5 34 5c0 16-9 25-25 25z" fill="rgb(var(--pf-primary))" />
      <path d="M14 35c0-9 6-15 20-15 0 9-6 15-20 15z" fill="rgb(var(--pf-accent))" fillOpacity="0.95" />
    </svg>
  )
}

/** Logo complet (marque + nom) de la barre latérale ; couleurs du texte selon l'Apparence. */
export function PlanificatorLogo({ subtitle }: { subtitle?: string }) {
  return (
    <div className="flex items-center gap-2.5">
      <PlanificatorMark className="h-9 w-9" />
      <div className="min-w-0">
        <p className="font-display text-[17px] font-extrabold leading-tight tracking-[-0.03em] text-pf-ink">Planificator</p>
        {subtitle && <p className="truncate text-[11.5px] text-pf-muted">{subtitle}</p>}
      </div>
    </div>
  )
}
