import Link from "next/link"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { BedDouble, MapPin, Phone, Truck } from "@/components/icons/icones"
import { RatingStars } from "@/components/logements/RatingStars"
import { BookingSearchLink } from "@/components/logements/BookingSearchLink"
import { HOUSING_SUGGESTION_RADIUS_KM, bedsSummary } from "@/lib/housing/housing-geo"
import type { HousingSuggestionsResult } from "@/lib/housing/housing-suggestions"

const euros = (cents: number) => `${(cents / 100).toFixed(2).replace(".", ",")} €`

/** Encadré « Logements proposés » : d'abord le carnet, puis une recherche Booking déjà remplie. */
export function HousingSuggestionsCard({
  result,
  bookingDestination,
  checkin,
  checkout,
}: {
  result: HousingSuggestionsResult
  bookingDestination: string
  checkin: string | null
  checkout: string | null
}) {
  const { suggestions } = result
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Logements proposés</CardTitle>
        <p className="text-sm text-muted-foreground">Autour de : {result.targetLabel}</p>
      </CardHeader>
      <CardContent className="space-y-5">
        <section className="space-y-3" aria-labelledby="carnet-propose">
          <h3 id="carnet-propose" className="text-sm font-semibold text-slate-700">Déjà utilisés (carnet des logements)</h3>
          {suggestions.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Aucun logement du carnet à moins de {HOUSING_SUGGESTION_RADIUS_KM} km
              {result.targetLocated ? "" : " (adresse du chantier non située : recherche faite sur le département)"}.
            </p>
          ) : (
            <ul className="grid gap-3 md:grid-cols-2">
              {suggestions.map((s) => (
                <li key={s.id}>
                  <Link
                    href={`/logements/carnet/${s.id}`}
                    className="block rounded-lg border p-3 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="font-medium text-slate-800">{s.name ?? s.address}</p>
                      <span className="shrink-0 text-xs font-semibold text-slate-600">
                        {s.distanceKm !== null ? `${s.distanceKm.toLocaleString("fr-FR")} km` : "même département"}
                      </span>
                    </div>
                    <p className="mt-0.5 flex items-start gap-1.5 text-xs text-slate-500">
                      <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                      {[s.name ? s.address : null, [s.zipCode, s.city].filter(Boolean).join(" ")].filter(Boolean).join(", ")}
                    </p>
                    <div className="mt-1.5"><RatingStars value={s.rating} /></div>
                    <p className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-500">
                      <span>{s.stays} séjour{s.stays > 1 ? "s" : ""}</span>
                      {s.beds !== null && <span><BedDouble className="mr-0.5 inline h-3.5 w-3.5 text-slate-400" />{s.beds} couchage{s.beds > 1 ? "s" : ""}</span>}
                      {bedsSummary(s.singleBeds, s.doubleBeds) && <span>{bedsSummary(s.singleBeds, s.doubleBeds)}</span>}
                      {s.nightlyPriceCents !== null && <span>{euros(s.nightlyPriceCents)} / nuit</span>}
                      {s.truckParking && <span><Truck className="mr-0.5 inline h-3.5 w-3.5 text-slate-400" />Parking utilitaire</span>}
                      {s.hostPhone && <span><Phone className="mr-0.5 inline h-3.5 w-3.5 text-slate-400" />{s.hostPhone}</span>}
                    </p>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="space-y-2 border-t pt-4" aria-labelledby="booking-propose">
          <h3 id="booking-propose" className="text-sm font-semibold text-slate-700">Chercher un nouveau logement</h3>
          <p className="text-sm text-muted-foreground">
            Ouvre Booking avec le lieu {checkin ? "et les dates du chantier " : ""}déjà remplis. Une fois réservé, l&apos;e-mail de
            confirmation est lu par Planificator et le logement rejoint le carnet.
          </p>
          <BookingSearchLink destination={bookingDestination} checkin={checkin} checkout={checkout} />
        </section>
      </CardContent>
    </Card>
  )
}
