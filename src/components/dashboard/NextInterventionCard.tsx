"use client"

import { useId } from "react"
import Link from "next/link"
import { motion } from "motion/react"
import { ArrowRight, MapPin, Navigation } from "lucide-react"
import { cn } from "@/lib/utils"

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

const ROUTE = "M54 138 C 90 138, 96 68, 168 68 S 240 128, 320 86"
const EASE = [0.6, 0, 0.2, 1] as const

/**
 * Fiche « Prochaine intervention » : plan stylisé sans photo (pâtés de maisons, rivière, parc — décor, pas une vraie
 * carte), trajet en pointillés jusqu'à un repère en forme de feuille, puis le chantier, la date, l'équipe et deux
 * actions. Couleurs tirées des jetons `pf` : suit l'Apparence (Clair, Sombre, Terre). Le trajet se dessine à
 * l'arrivée et le repère pulse doucement (coupés si l'appareil réduit les animations).
 */
export function NextInterventionCard({ intervention }: { intervention: NextIntervention | null }) {
  const maskId = `trajet-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`
  return (
    <section className="flex h-full flex-col rounded-[20px] border border-pf-line bg-pf-card p-4 shadow-[0_1px_2px_rgb(var(--pf-ink)/0.04),0_18px_36px_-26px_rgb(var(--pf-primary)/0.35)]">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-[11.5px] font-bold uppercase tracking-[0.09em] text-pf-muted">Prochaine intervention</h2>
        <Link href="/planning" className="shrink-0 whitespace-nowrap text-[12.5px] font-bold text-pf-primary-ink hover:underline">Planning →</Link>
      </div>

      <div className="relative h-[190px] overflow-hidden rounded-[14px] border border-pf-line bg-pf-bg2" aria-hidden="true">
        <svg viewBox="0 0 420 210" preserveAspectRatio="xMidYMid slice" className="h-full w-full">
          <path d="M300 0h120v70c-30 10-60 4-84-14-18-14-30-34-36-56z" className="fill-pf-accent-soft" />
          <path d="M0 150c60-20 110 10 170-6s110-50 170-40 60 22 80 26" fill="none" strokeWidth="10" strokeLinecap="round" className="stroke-pf-primary/15" />
          <g className="fill-pf-card opacity-75">
            {[[18, 16, 70, 44], [104, 16, 56, 44], [176, 16, 96, 44], [18, 76, 44, 44], [78, 76, 82, 44], [176, 76, 50, 44], [242, 76, 70, 44], [328, 96, 74, 40], [40, 168, 90, 34], [200, 164, 64, 38], [282, 164, 120, 38]].map(([x, y, w, h]) => (
              <rect key={`${x}-${y}`} x={x} y={y} width={w} height={h} rx="8" />
            ))}
          </g>
          {intervention && (
            <>
              <path d={ROUTE} fill="none" strokeWidth="7" strokeLinecap="round" className="stroke-pf-card" />
              {/* Pointillés révélés par un masque qui se dessine (le tracé lui-même garde ses tirets). */}
              <mask id={maskId} maskUnits="userSpaceOnUse">
                <motion.path
                  d={ROUTE}
                  fill="none"
                  stroke="#fff"
                  strokeWidth="10"
                  strokeLinecap="round"
                  initial={{ pathLength: 0 }}
                  animate={{ pathLength: 1 }}
                  transition={{ duration: 1.6, delay: 0.25, ease: EASE }}
                />
              </mask>
              <path d={ROUTE} fill="none" strokeWidth="3.6" strokeLinecap="round" strokeDasharray="3 5.5" className="stroke-pf-primary" mask={`url(#${maskId})`} />
              <circle cx="54" cy="138" r="6" strokeWidth="2.5" className="fill-pf-card stroke-pf-ink" />
              <g transform="translate(320 86)">
                <motion.circle
                  r="10"
                  className="fill-pf-primary"
                  initial={{ scale: 0.6, opacity: 0.45 }}
                  animate={{ scale: 2.4, opacity: 0 }}
                  transition={{ duration: 2, repeat: Infinity, ease: "easeOut", delay: 1.8 }}
                />
                <path d="M0 0C-2-12 2-22 14-26c2 12-2 22-14 26z" className="fill-pf-primary" />
                <path d="M0 0c-8-3-12-9-12-16 8 2 12 8 12 16z" className="fill-pf-accent" />
              </g>
            </>
          )}
        </svg>
        {intervention && (
          <>
            <span className="absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full border border-pf-line bg-pf-card px-3 py-1.5 text-[12.5px] font-bold text-pf-ink shadow-[0_6px_16px_-8px_rgb(var(--pf-ink)/0.35)]">
              <span className="h-[7px] w-[7px] rounded-full bg-pf-primary" />
              {intervention.whenLabel}
            </span>
            <span className={cn(
              "absolute right-3 top-3 rounded-full border border-pf-line bg-pf-card px-3 py-1.5 text-[12.5px] font-bold shadow-[0_6px_16px_-8px_rgb(var(--pf-ink)/0.35)]",
              intervention.status === "CONFIRMED" ? "text-pf-accent-ink" : "text-pf-hotel",
            )}>
              {intervention.status === "CONFIRMED" ? "Confirmée" : "À confirmer"}
            </span>
            {intervention.travelLabel && (
              <span className="absolute bottom-3 right-3 rounded-full border border-pf-line bg-pf-card px-3 py-1.5 text-[12.5px] font-bold text-pf-ink shadow-[0_6px_16px_-8px_rgb(var(--pf-ink)/0.35)]">
                {intervention.travelLabel}
              </span>
            )}
          </>
        )}
      </div>

      {intervention ? (
        <div className="flex flex-1 flex-col">
          <h3 className="mt-3.5 font-display text-[21px] font-extrabold leading-tight tracking-[-0.025em] text-pf-ink [overflow-wrap:anywhere]">{intervention.worksiteName}</h3>
          <p className="mt-1 flex items-start gap-1.5 text-[13.5px] text-pf-muted">
            <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{intervention.dateLabel}{intervention.address ? ` · ${intervention.address}` : ""}</span>
          </p>
          {intervention.teamName && (
            <div className="mt-3 flex items-center gap-2.5 text-[13.5px] font-semibold text-pf-ink">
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
            </div>
          )}
          {intervention.preparation && (
            <PreparationBar done={intervention.preparation.done} total={intervention.preparation.total} />
          )}
          <div className="mt-auto flex gap-2.5 pt-4">
            <Link
              href={intervention.href}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-[20px_4px_20px_4px] bg-pf-primary px-4 py-2.5 text-sm font-bold text-white shadow-[0_10px_22px_-12px_rgb(var(--pf-primary))] outline-none transition-transform hover:-translate-y-0.5 focus-visible:ring-2 focus-visible:ring-pf-primary/60 focus-visible:ring-offset-2 motion-reduce:transition-none"
            >
              Ouvrir la fiche <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
            {intervention.address && (
              <a
                href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(intervention.address)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-[20px_4px_20px_4px] border-2 border-pf-primary/70 px-4 py-2 text-sm font-bold text-pf-primary-ink outline-none transition-colors hover:bg-pf-primary-soft focus-visible:ring-2 focus-visible:ring-pf-primary/60"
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
    <div className="mt-3.5 rounded-[12px] border border-pf-line bg-pf-bg2 px-3.5 py-3">
      <div className="flex items-baseline justify-between gap-3 text-[13px]">
        <span className="font-bold text-pf-ink">Préparation {done}/{total}</span>
        <span className="text-[12px] text-pf-muted">
          {remaining === 0 ? "Tout est prêt" : `${remaining} tâche${remaining > 1 ? "s" : ""} restante${remaining > 1 ? "s" : ""}`}
        </span>
      </div>
      <div
        className="mt-2 h-2 overflow-hidden rounded-full bg-pf-line"
        role="progressbar"
        aria-label="Préparation de l'intervention"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={done}
      >
        <motion.div
          className="h-full rounded-full bg-pf-primary"
          initial={{ width: 0 }}
          animate={{ width: `${percent}%` }}
          transition={{ duration: 1, delay: 0.4, ease: EASE }}
        />
      </div>
    </div>
  )
}
