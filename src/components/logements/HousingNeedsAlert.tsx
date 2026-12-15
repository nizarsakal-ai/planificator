import Link from "next/link"
import { AlertTriangle, BedDouble, Plus, Search } from "@/components/icons/icones"
import { NouveauLogementDialog } from "@/components/logements/NouveauLogementDialog"
import { HOUSING_NEED_HORIZON_DAYS, HOUSING_NEED_MIN_KM, stayPrefillForNeed, type HousingNeedsResult } from "@/lib/housing/housing-needs"

const day = (iso: string) =>
  new Intl.DateTimeFormat("fr-FR", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`))

/**
 * Encadré « Équipes sans logement » : chantiers loin du départ dans les deux prochaines semaines
 * sans séjour réservé. Proposé : le logement du carnet le plus proche, ou une recherche Booking déjà remplie.
 */
export function HousingNeedsAlert({ result, teams }: { result: HousingNeedsResult; teams: { id: string; name: string }[] }) {
  const { needs, unlocatedWorksites } = result
  if (needs.length === 0) return null
  const teamCount = new Set(needs.map((n) => n.teamId)).size

  return (
    <section
      aria-labelledby="housing-needs-title"
      className="rounded-xl border border-amber-300 bg-amber-50 p-4 dark:border-amber-700/60 dark:bg-amber-950/30"
    >
      <h2 id="housing-needs-title" className="flex items-center gap-2 text-sm font-semibold text-amber-900 dark:text-amber-200">
        <AlertTriangle className="h-4 w-4" />
        {teamCount} équipe{teamCount > 1 ? "s" : ""} sans logement dans les {HOUSING_NEED_HORIZON_DAYS} prochains jours
      </h2>
      <p className="mt-1 text-xs text-amber-800/80 dark:text-amber-200/70">
        Chantiers à plus de {HOUSING_NEED_MIN_KM} km du départ, sans séjour réservé pour ces nuits-là.
      </p>

      <ul className="mt-3 divide-y divide-amber-200 dark:divide-amber-800/50">
        {needs.map((n) => (
          <li key={`${n.teamId}-${n.worksiteId}-${n.from}`} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
            <div className="min-w-0 text-sm text-slate-800 dark:text-slate-200">
              <p>
                <span className="font-semibold">{n.teamName}</span>
                <span className="text-slate-500"> · {n.worksiteName} · {n.distanceKm} km</span>
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                {n.from === n.to ? day(n.from) : `${day(n.from)} → ${day(n.to)}`} · {n.days} nuit{n.days > 1 ? "s" : ""} · {n.people} personne{n.people > 1 ? "s" : ""}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {n.nearestPlace && (
                <Link
                  href={`/logements/carnet/${n.nearestPlace.id}`}
                  className="inline-flex items-center gap-1.5 rounded-md border border-amber-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-amber-100 dark:border-amber-700 dark:bg-transparent dark:text-slate-200 dark:hover:bg-amber-900/40"
                  title={n.nearbyPlaces > 1 ? `${n.nearbyPlaces} logements du carnet à moins de 30 km` : "Logement du carnet à moins de 30 km"}
                >
                  <BedDouble className="h-3.5 w-3.5" />
                  {n.nearestPlace.name ?? n.nearestPlace.city ?? "Carnet"} · {n.nearestPlace.distanceKm.toLocaleString("fr-FR")} km
                  {n.nearestPlace.rating != null && (
                    <span className="text-amber-500" aria-label={`noté ${n.nearestPlace.rating} sur 5`}>· ★ {n.nearestPlace.rating}</span>
                  )}
                </Link>
              )}
              <a
                href={n.bookingUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-slate-700 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-300"
              >
                <Search className="h-3.5 w-3.5" />
                Chercher sur Booking
              </a>
              {teams.some((t) => t.id === n.teamId) && (
                <NouveauLogementDialog
                  teams={teams}
                  prefill={stayPrefillForNeed(n)}
                  trigger={
                    <button
                      type="button"
                      className="inline-flex items-center gap-1.5 rounded-md border border-amber-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-amber-100 dark:border-amber-700 dark:bg-transparent dark:text-slate-200 dark:hover:bg-amber-900/40"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Créer le séjour
                    </button>
                  }
                />
              )}
            </div>
          </li>
        ))}
      </ul>

      {unlocatedWorksites > 0 && (
        <p className="mt-2 text-xs text-amber-800/80 dark:text-amber-200/70">
          {unlocatedWorksites} chantier{unlocatedWorksites > 1 ? "s" : ""} du planning sans adresse reconnue : non pris en compte.
        </p>
      )}
    </section>
  )
}
