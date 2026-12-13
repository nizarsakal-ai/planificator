import { AlertTriangle } from "@/components/icons/icones"
import type { HousingNeedsResult } from "@/lib/housing/housing-needs"

const dayFormat = new Intl.DateTimeFormat("fr-FR", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })

function fmtDay(key: string) {
  return dayFormat.format(new Date(`${key}T00:00:00Z`))
}

/** Séjours réservés dont l'équipe n'a pas de chantier, ou seulement des chantiers loin du logement. */
export function HousingStaysToCheck({ stays }: { stays: HousingNeedsResult["staysToCheck"] }) {
  if (stays.length === 0) return null
  return (
    <section className="rounded-xl border border-sky-200 bg-sky-50 p-4">
      <h2 className="flex items-center gap-2 text-sm font-semibold text-sky-900">
        <AlertTriangle className="h-4 w-4" />
        {stays.length} séjour{stays.length > 1 ? "s" : ""} à vérifier
      </h2>
      <p className="mt-0.5 text-xs text-sky-800/80">
        Logement réservé, mais le planning ne prévoit pas de chantier à proximité pour ces nuits-là.
      </p>
      <ul className="mt-3 space-y-1.5">
        {stays.map((s) => (
          <li key={s.id} className="flex flex-wrap items-baseline gap-x-2 text-sm text-sky-950">
            <span className="font-semibold">{s.teamName}</span>
            <span className="text-sky-900/80">
              · {s.label} · {fmtDay(s.start)} → {fmtDay(s.end)}
            </span>
            <span className="font-medium">
              —{" "}
              {s.reason === "no-work"
                ? "aucun chantier prévu"
                : `chantier le plus proche à ${Math.round(s.nearestWorksite!.distanceKm)} km (${s.nearestWorksite!.name})`}
            </span>
            {s.freeCancellationUntil && (
              <span className="text-sky-900/80">· annulation gratuite jusqu&apos;au {fmtDay(s.freeCancellationUntil)}</span>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
