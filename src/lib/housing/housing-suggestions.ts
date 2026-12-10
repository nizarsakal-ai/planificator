// ═══════════════════════════════════════════════════════════════════════════
// Carnet des logements — logements déjà connus proposés pour une consultation ou un chantier.
// 1. Les lieux du carnet à moins de 30 km de l'adresse du chantier, du plus proche au plus loin.
// 2. À défaut de position connue, les lieux du même département.
// Les lieux sans position sont situés au passage (quelques-uns par appel) et la position est enregistrée.
// ═══════════════════════════════════════════════════════════════════════════

import type { PrismaClient } from "@prisma/client"
import type { GeocodePort } from "@/lib/geo/geocode.port"
import {
  HOUSING_SUGGESTION_LIMIT,
  HOUSING_SUGGESTION_RADIUS_KM,
  departmentOf,
  distanceKm,
  type LatLng,
} from "./housing-geo"

/** Nombre maximal de lieux situés sur la carte par appel (borne le temps d'affichage de la page). */
export const HOUSING_GEOCODE_PER_CALL = 8

type Db = Pick<PrismaClient, "housingPlace">

export interface HousingTarget {
  address: string | null
  zipCode: string | null
  city: string | null
}

export interface HousingSuggestion {
  id: string
  name: string | null
  address: string
  zipCode: string | null
  city: string | null
  rating: number | null
  beds: number | null
  singleBeds: number | null
  doubleBeds: number | null
  nightlyPriceCents: number | null
  truckParking: boolean | null
  hostPhone: string | null
  stays: number
  /** Distance au chantier en km, ou null si le lieu est proposé parce qu'il est dans le même département. */
  distanceKm: number | null
}

export interface HousingSuggestionsResult {
  /** Adresse du chantier utilisée pour la recherche (affichée et reprise dans la recherche Booking). */
  targetLabel: string
  targetLocated: boolean
  suggestions: HousingSuggestion[]
}

export function housingTargetLabel(t: HousingTarget): string {
  const area = [t.zipCode, t.city].filter((v) => v && v.trim()).join(" ")
  return [t.address?.trim(), area].filter(Boolean).join(", ")
}

const placeAddress = (p: { address: string; zipCode: string | null; city: string | null }) =>
  [p.address, [p.zipCode, p.city].filter(Boolean).join(" ")].filter(Boolean).join(", ")

export async function suggestHousingPlaces(
  db: Db,
  companyId: string,
  target: HousingTarget,
  geocoder: GeocodePort,
): Promise<HousingSuggestionsResult | null> {
  const targetLabel = housingTargetLabel(target)
  if (!targetLabel) return null

  const places = await db.housingPlace.findMany({
    where: { companyId },
    select: {
      id: true, name: true, address: true, zipCode: true, city: true, rating: true, beds: true, singleBeds: true, doubleBeds: true,
      nightlyPriceCents: true, truckParking: true, hostPhone: true, latitude: true, longitude: true,
      _count: { select: { accommodations: true } },
    },
  })

  // Position du chantier, et des lieux du carnet qui n'en ont pas encore (en parallèle, en nombre borné).
  const missing = places.filter((p) => p.latitude === null || p.longitude === null).slice(0, HOUSING_GEOCODE_PER_CALL)
  const [targetPos, ...found] = await Promise.all([
    geocoder.geocodeAddress(targetLabel),
    ...missing.map((p) => geocoder.geocodeAddress(placeAddress(p))),
  ])
  await Promise.all(
    missing.map(async (p, i) => {
      const pos = found[i]
      if (!pos) return
      p.latitude = pos.latitude
      p.longitude = pos.longitude
      await db.housingPlace.updateMany({ where: { id: p.id, companyId }, data: { latitude: pos.latitude, longitude: pos.longitude } })
    }),
  )

  const department = departmentOf(target.zipCode) ?? departmentOf(target.address)
  const scored: HousingSuggestion[] = []
  for (const p of places) {
    let km: number | null = null
    if (targetPos && p.latitude !== null && p.longitude !== null) {
      km = distanceKm(targetPos as LatLng, { latitude: p.latitude, longitude: p.longitude })
      if (km > HOUSING_SUGGESTION_RADIUS_KM) continue
    } else if (!department || departmentOf(p.zipCode) !== department) {
      continue
    }
    scored.push({
      id: p.id, name: p.name, address: p.address, zipCode: p.zipCode, city: p.city, rating: p.rating,
      beds: p.beds, singleBeds: p.singleBeds, doubleBeds: p.doubleBeds, nightlyPriceCents: p.nightlyPriceCents, truckParking: p.truckParking, hostPhone: p.hostPhone,
      stays: p._count.accommodations, distanceKm: km === null ? null : Math.round(km * 10) / 10,
    })
  }

  // Les plus proches d'abord ; à distance égale (ou inconnue), les mieux notés puis les plus utilisés.
  scored.sort((a, b) => {
    if (a.distanceKm !== null && b.distanceKm !== null && a.distanceKm !== b.distanceKm) return a.distanceKm - b.distanceKm
    if (a.distanceKm === null !== (b.distanceKm === null)) return a.distanceKm === null ? 1 : -1
    return (b.rating ?? 0) - (a.rating ?? 0) || b.stays - a.stays
  })

  return { targetLabel, targetLocated: Boolean(targetPos), suggestions: scored.slice(0, HOUSING_SUGGESTION_LIMIT) }
}
