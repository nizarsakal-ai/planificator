"use client"

import Link from "next/link"
import { ArrowRight, MapPin, Navigation } from "@/components/icons/icones"
import { cn } from "@/lib/utils"

/** Éléments de la fiche menant au chantier : survol discret et anneau de focus clavier. */
const LINK = "outline-none transition-colors hover:border-pf-primary/50 hover:bg-pf-primary-soft/40 focus-visible:ring-2 focus-visible:ring-pf-primary/60 motion-reduce:transition-none"

/** Données de la prochaine intervention, préparées par le serveur (aucune date relative calculée côté navigateur). */
export interface NextIntervention {
  href: string
  worksiteName: string
  address: string | null
  /** « Aujourd'hui », « Demain », « Dans 4 jours »… */
  whenLabel: string
  /** « Mar. 11 mars » */
  dateLabel: string
  status: "CONFIRMED" | "PENDING"
  teamName: string | null
  /** Initiales des membres de l'équipe (trois au plus affichées). */
  initials: string[]
  memberCount: number
  /** « 18 km · 20 min » depuis le dépôt ; null si la distance n'est pas connue. */
  travelLabel: string | null
  /** Tâches du chantier terminées / total ; null si aucune tâche. */
  preparation: { done: number; total: number } | null
}


/**
 * Fiche « Prochaine intervention » : quand, état, trajet depuis le dépôt, puis le chantier, la date, l'équipe et deux
 * actions. Charte graphique : pas d'illustration décorative ni d'animation. Couleurs des jetons `pf` (suit l'Apparence).
 */
export function NextInterventionCard({ intervention }: { intervention: NextIntervention | null }) {
  return (
    <section className="flex h-full flex-col rounded-lg border border-pf-line bg-pf-card p-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-[13px] font-semibold text-pf-muted">Prochaine intervention</h2>
        <Link href="/planning" className="shrink-0 whitespace-nowrap text-[12.5px] font-bold text-pf-primary-ink hover:underline">Planning →</Link>
      </div>

      {intervention && (
        <div className="flex flex-wrap items-center gap-2 text-[12.5px] font-semibold">
          <Link href={intervention.href} className={cn("rounded border border-pf-line bg-pf-bg2 px-2 py-1 text-pf-ink", LINK)}>{intervention.whenLabel}</Link>
          <Link
            href={intervention.href}
            title={intervention.status === "CONFIRMED" ? "Ouvrir le chantier" : "Ouvrir le chantier pour confirmer l'intervention"}
            className={cn("rounded border border-pf-line px-2 py-1", intervention.status === "CONFIRMED" ? "text-pf-accent-ink" : "text-pf-hotel", LINK)}
          >
            {intervention.status === "CONFIRMED" ? "Confirmée" : "À confirmer"}
          </Link>
          {intervention.travelLabel && <span className="ml-auto text-pf-muted">{intervention.travelLabel}</span>}
        </div>
      )}

      {intervention ? (
        <div className="flex flex-1 flex-col">
          <h3 className="mt-3.5 font-display text-[21px] font-extrabold leading-tight tracking-[-0.025em] text-pf-ink [overflow-wrap:anywhere]">
            <Link href={intervention.href} className="rounded-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-pf-primary/60">{intervention.worksiteName}</Link>
          </h3>
          <p className="mt-1 flex items-start gap-1.5 text-[13.5px] text-pf-muted">
            <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{intervention.dateLabel}{intervention.address ? ` · ${intervention.address}` : ""}</span>
          </p>
          {intervention.teamName && (
            <Link href={intervention.href} className={cn("mt-3 flex items-center gap-2.5 rounded-md text-[13.5px] font-semibold text-pf-ink", LINK)}>
              <span className="flex" aria-hidden="true">
                {intervention.initials.slice(0, 3).map((initials, index) => (
                  <span
                    key={`${initials}-${index}`}
                    className={cn(
                      "-ml-2 grid h-7 w-7 place-items-center rounded-full border-2 border-pf-card text-[10.5px] font-bold first:ml-0",
                      ["bg-pf-primary-soft text-pf-primary-ink", "bg-pf-accent-soft text-pf-accent-ink", "bg-pf-hotel-soft text-pf-hotel"][index],
                    )}
                  >
                    {initials}
                  </span>
                ))}
              </span>
              <span>
                {intervention.teamName}
                {intervention.memberCount > 0 && ` · ${intervention.memberCount} personne${intervention.memberCount > 1 ? "s" : ""}`}
              </span>
            </Link>
          )}
          {intervention.preparation && (
            <Link href={intervention.href} aria-label="Voir la préparation sur la fiche du chantier" className={cn("mt-3.5 block rounded-md", LINK)}>
              <PreparationBar done={intervention.preparation.done} total={intervention.preparation.total} />
            </Link>
          )}
          <div className="mt-auto flex gap-2.5 pt-4">
            <Link
              href={intervention.href}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-md bg-pf-primary px-4 py-2.5 text-sm font-bold text-white outline-none transition-transform focus-visible:ring-2 focus-visible:ring-pf-primary/60 focus-visible:ring-offset-2 motion-reduce:transition-none"
            >
              Ouvrir la fiche <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
            {intervention.address && (
              <a
                href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(intervention.address)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-md border-2 border-pf-primary/70 px-4 py-2 text-sm font-bold text-pf-primary-ink outline-none transition-colors hover:bg-pf-primary-soft focus-visible:ring-2 focus-visible:ring-pf-primary/60"
              >
                <Navigation className="h-4 w-4" aria-hidden="true" /> Itinéraire
              </a>
            )}
          </div>
        </div>
      ) : (
        <p className="mt-4 text-center text-sm text-pf-muted">Aucune intervention planifiée pour le moment.</p>
      )}
    </section>
  )
}

/** Avancement de la préparation : tâches du chantier terminées sur le total, avec ce qu'il reste. */
function PreparationBar({ done, total }: { done: number; total: number }) {
  const remaining = total - done
  const percent = Math.round((done / total) * 100)
  return (
    <div className="rounded-md border border-pf-line bg-pf-bg2 px-3.5 py-3">
      <div className="flex items-baseline justify-between gap-3 text-[13px]">
        <span className="font-bold text-pf-ink">Préparation {done}/{total}</span>
        <span className="text-[12px] text-pf-muted">
          {remaining === 0 ? "Tout est prêt" : `${remaining} tâche${remaining > 1 ? "s" : ""} restante${remaining > 1 ? "s" : ""}`}
        </span>
      </div>
      <div
        className="mt-2 h-1.5 overflow-hidden rounded-sm bg-pf-line"
        role="progressbar"
        aria-label="Préparation de l'intervention"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={done}
      >
        <div className="h-full bg-pf-primary" style={{ width: `${percent}%` }} />
      </div>
    </div>
  )
}
