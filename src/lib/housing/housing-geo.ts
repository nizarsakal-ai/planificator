// ═══════════════════════════════════════════════════════════════════════════
// Carnet des logements — calculs de proximité et lien de recherche Booking (fonctions pures).
// ═══════════════════════════════════════════════════════════════════════════

export interface LatLng {
  latitude: number
  longitude: number
}

/** Rayon de recherche autour du chantier, en kilomètres. */
export const HOUSING_SUGGESTION_RADIUS_KM = 30
/** Nombre maximal de logements du carnet proposés. */
export const HOUSING_SUGGESTION_LIMIT = 5

/** Distance à vol d'oiseau entre deux points, en kilomètres. */
export function distanceKm(a: LatLng, b: LatLng): number {
  const R = 6371
  const rad = (d: number) => (d * Math.PI) / 180
  const dLat = rad(b.latitude - a.latitude)
  const dLng = rad(b.longitude - a.longitude)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** Département d'un code postal (« 76000 » → « 76 », « 97411 » → « 974 », Corse « 20 »). */
export function departmentOf(zipCode: string | null | undefined): string | null {
  const zip = zipCode?.match(/\b(\d{5})\b/)?.[1]
  if (!zip) return null
  return zip.startsWith("97") || zip.startsWith("98") ? zip.slice(0, 3) : zip.slice(0, 2)
}

const isoDay = (d: Date) => d.toISOString().slice(0, 10)

export interface BookingSearchInput {
  destination: string
  checkin?: Date | null
  checkout?: Date | null
  adults: number
  rooms: number
}

/**
 * Lien vers une recherche Booking.com déjà remplie (lieu, dates, nombre de personnes et de chambres).
 * Aucune donnée n'est envoyée à Booking par Planificator : c'est la personne qui ouvre le lien.
 * Départ le lendemain du dernier jour de chantier (la nuit du dernier jour est comprise).
 */
export function buildBookingSearchUrl(input: BookingSearchInput): string {
  const url = new URL("https://www.booking.com/searchresults.fr.html")
  url.searchParams.set("ss", input.destination.trim().slice(0, 200))
  const adults = Math.min(30, Math.max(1, Math.round(input.adults)))
  const rooms = Math.min(30, Math.max(1, Math.min(adults, Math.round(input.rooms))))
  if (input.checkin) {
    const checkin = new Date(Date.UTC(input.checkin.getUTCFullYear(), input.checkin.getUTCMonth(), input.checkin.getUTCDate()))
    const last = input.checkout && input.checkout >= checkin ? input.checkout : checkin
    const checkout = new Date(Date.UTC(last.getUTCFullYear(), last.getUTCMonth(), last.getUTCDate() + 1))
    url.searchParams.set("checkin", isoDay(checkin))
    url.searchParams.set("checkout", isoDay(checkout))
  }
  url.searchParams.set("group_adults", String(adults))
  url.searchParams.set("no_rooms", String(rooms))
  url.searchParams.set("group_children", "0")
  return url.toString()
}

/** « 4 lits séparés · 1 lit double », ou null si rien n'est renseigné. */
export function bedsSummary(singleBeds: number | null, doubleBeds: number | null): string | null {
  const parts: string[] = []
  if (singleBeds) parts.push(`${singleBeds} lit${singleBeds > 1 ? "s" : ""} séparé${singleBeds > 1 ? "s" : ""}`)
  if (doubleBeds) parts.push(`${doubleBeds} lit${doubleBeds > 1 ? "s" : ""} double${doubleBeds > 1 ? "s" : ""}`)
  return parts.length ? parts.join(" · ") : null
}
