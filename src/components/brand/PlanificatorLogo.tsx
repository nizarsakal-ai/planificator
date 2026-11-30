import { cn } from "@/lib/utils"

/**
 * Marque Planificator — « Semaine » : un carré dans la couleur principale (violet bleuté, terracotta en « Terre »)
 * portant une grille de jours, dont une case pleine et une case vert d'eau. SVG inline, sans asset distant ;
 * couleurs tirées des jetons `pf` (suivent l'Apparence).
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
      <rect x="3" y="3" width="34" height="34" rx="9" fill="rgb(var(--pf-primary))" />
      <g fill="#ffffff" fillOpacity="0.35">
        <rect x="9" y="11" width="6" height="6" rx="1.8" />
        <rect x="17" y="11" width="6" height="6" rx="1.8" />
        <rect x="9" y="21" width="6" height="6" rx="1.8" />
        <rect x="25" y="21" width="6" height="6" rx="1.8" />
      </g>
      <rect x="25" y="11" width="6" height="6" rx="1.8" fill="#ffffff" />
      <rect x="17" y="21" width="6" height="6" rx="1.8" fill="rgb(var(--pf-accent))" />
    </svg>
  )
}

/** Logo complet (marque + nom) de la barre latérale ; couleurs du texte selon l'Apparence. */
export function PlanificatorLogo({ subtitle }: { subtitle?: string }) {
  return (
    <div className="flex items-center gap-2.5">
      <PlanificatorMark className="h-8 w-8" />
      <div className="min-w-0">
        <p className="text-[16px] font-bold leading-tight tracking-[-0.02em] text-pf-ink">Planificator</p>
        {subtitle && <p className="truncate text-[11.5px] text-pf-muted">{subtitle}</p>}
      </div>
    </div>
  )
}
