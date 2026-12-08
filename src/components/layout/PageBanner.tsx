import type { ReactNode } from "react"
import { cn } from "@/lib/utils"

/**
 * Bandeau de page commun : un aplat de la couleur principale du mode d'apparence actif (jeton `pf-primary` :
 * Clair, Nuit ou Terre), sans photo, dégradé ni motif. Le titre est le vrai `<h1>` de la page.
 */

/** Pages qui affichent un bandeau (le nom ne sert plus qu'à identifier la page). */
export const PAGE_BANNER_THEMES = [
  "employes", "dashboard", "rapports", "chantiers", "photosEngins", "vehicules", "stock", "achats", "materiel",
  "logements", "reserves", "planning", "gantt", "calendrier", "personnel", "monPlanning", "planningEquipe",
  "equipes", "absences", "pointages", "notesDeFrais", "prePaie", "documentsRh", "clients", "consultations",
  "pipeline", "opportunites", "bibliotheque", "indicateurs", "devis", "bonsDeCommande", "bonsDeLivraison",
  "factures", "avoirs", "comptabilite", "facturesFournisseurs", "budgets", "parametres", "mesAbsences",
  "mesNotesDeFrais", "pointage", "mesDocuments", "profil", "assistant", "boutique", "depotFactures", "marketing",
  "automatisations", "connecteurs", "imprimerie", "studioDocuments", "entreprises",
] as const

export type PageBannerTheme = (typeof PAGE_BANNER_THEMES)[number]

export function PageBanner({
  title, subtitle, eyebrow, className,
}: {
  theme: PageBannerTheme
  title: ReactNode
  subtitle?: ReactNode
  /** Petite ligne au-dessus du titre (ex. la date sur le tableau de bord). */
  eyebrow?: ReactNode
  className?: string
}) {
  return (
    <section className={cn("flex min-h-28 items-center rounded-lg bg-pf-primary sm:min-h-32 lg:min-h-36", className)}>
      <div className="max-w-xl px-5 py-4 sm:px-8">
        {eyebrow && <p className="mb-1 text-[12.5px] font-semibold text-white/85">{eyebrow}</p>}
        <h1 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-white/85">{subtitle}</p>}
      </div>
    </section>
  )
}
