// ═══════════════════════════════════════════════════════════════════════════
// Logements — équipes qui travaillent loin dans les deux prochaines semaines sans séjour réservé.
// Un jour de chantier « loin » (à plus de HOUSING_NEED_MIN_KM du point de départ, à vol d'oiseau)
// est couvert si un séjour non annulé de l'équipe l'englobe (dates d'arrivée et de départ comprises).
// Les jours non couverts qui se suivent, pour la même équipe et le même chantier, forment un besoin.
// Rien n'est envoyé aux équipes : l'alerte est seulement affichée aux administrateurs.
// ═══════════════════════════════════════════════════════════════════════════

import type { PrismaClient } from "@prisma/client"
import type { GeocodePort } from "@/lib/geo/geocode.port"
import { HOUSING_SUGGESTION_RADIUS_KM, buildBookingSearchUrl, distanceKm, type LatLng } from "./housing-geo"
import { PLANNED_MILEAGE_DEPOT, hasPlannedMileageDepot } from "@/lib/vehicules/planned-mileage-domain"

/** Au-delà de cette distance du point de départ, l'équipe dort sur place. */
export const HOUSING_NEED_MIN_KM = 100
/** Nombre de jours regardés, aujourd'hui compris. */
export const HOUSING_NEED_HORIZON_DAYS = 14
/** Chantiers situés sur la carte au passage (quelques-uns par affichage). */
export const HOUSING_NEED_GEOCODE_PER_CALL = 8

export interface WorkDay {
  teamId: string
  date: string // AAAA-MM-JJ
  worksiteId: string
  position: LatLng | null
}

export interface TeamStay {
  teamId: string
  start: string // AAAA-MM-JJ, arrivée
  end: string // AAAA-MM-JJ, départ
}

export interface HousingNeedSpan {
  teamId: string
  worksiteId: string
  distanceKm: number
  from: string
  to: string
  /** Jours de chantier sans logement (une nuit par jour). */
  days: number
}

const nextDay = (iso: string) => {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}

/** Calcul pur : jours loin non couverts, regroupés par équipe, chantier et jours qui se suivent. */
export function findHousingNeeds(input: { days: WorkDay[]; stays: TeamStay[]; depot: LatLng; minKm?: number }): HousingNeedSpan[] {
  const minKm = input.minKm ?? HOUSING_NEED_MIN_KM

  // Pour chaque équipe et chaque jour, le chantier le plus loin (une équipe peut en avoir deux le même jour).
  const farthest = new Map<string, { teamId: string; date: string; worksiteId: string; km: number }>()
  for (const d of input.days) {
    if (!d.position) continue
    const km = distanceKm(input.depot, d.position)
    if (km <= minKm) continue
    const key = `${d.teamId}|${d.date}`
    const prev = farthest.get(key)
    if (!prev || km > prev.km || (km === prev.km && d.worksiteId < prev.worksiteId)) {
      farthest.set(key, { teamId: d.teamId, date: d.date, worksiteId: d.worksiteId, km })
    }
  }

  const covered = (teamId: string, date: string) =>
    input.stays.some((s) => s.teamId === teamId && s.start <= date && date <= s.end)

  const open = [...farthest.values()]
    .filter((d) => !covered(d.teamId, d.date))
    .sort((a, b) => a.teamId.localeCompare(b.teamId) || a.date.localeCompare(b.date))

  const spans: HousingNeedSpan[] = []
  for (const d of open) {
    const last = spans[spans.length - 1]
    if (last && last.teamId === d.teamId && last.worksiteId === d.worksiteId && nextDay(last.to) === d.date) {
      last.to = d.date
      last.days += 1
      last.distanceKm = Math.max(last.distanceKm, Math.round(d.km))
    } else {
      spans.push({ teamId: d.teamId, worksiteId: d.worksiteId, distanceKm: Math.round(d.km), from: d.date, to: d.date, days: 1 })
    }
  }
  return spans.sort((a, b) => a.from.localeCompare(b.from) || a.teamId.localeCompare(b.teamId))
}

// ─── Lecture en base ─────────────────────────────────────────────────────────

type Db = Pick<PrismaClient, "assignment" | "accommodation" | "worksite" | "housingPlace" | "team" | "company">

export interface HousingNeed extends HousingNeedSpan {
  teamName: string
  people: number
  worksiteName: string
  worksiteAddress: string
  bookingUrl: string
  /** Logement du carnet le plus proche du chantier (moins de 30 km), s'il y en a un. */
  nearestPlace: { id: string; name: string | null; city: string | null; distanceKm: number } | null
  nearbyPlaces: number
}

export interface HousingNeedsResult {
  needs: HousingNeed[]
  /** Chantiers loin ou proches qu'on n'a pas encore pu situer (adresse absente ou introuvable). */
  unlocatedWorksites: number
  depotKnown: boolean
}

const isoUtc = (d: Date) => d.toISOString().slice(0, 10)

export async function loadHousingNeeds(db: Db, companyId: string, today: Date, geocoder: GeocodePort): Promise<HousingNeedsResult> {
  const from = new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()))
  const to = new Date(from)
  to.setUTCDate(to.getUTCDate() + HOUSING_NEED_HORIZON_DAYS - 1)

  // Point de départ : le siège connu (GALYA EVENTS), sinon l'adresse de la société.
  let depot: LatLng | null = null
  if (hasPlannedMileageDepot(companyId)) {
    depot = { latitude: PLANNED_MILEAGE_DEPOT.latitude, longitude: PLANNED_MILEAGE_DEPOT.longitude }
  } else {
    const company = await db.company.findUnique({ where: { id: companyId }, select: { address: true } })
    if (company?.address?.trim()) depot = await geocoder.geocodeAddress(company.address)
  }
  if (!depot) return { needs: [], unlocatedWorksites: 0, depotKnown: false }

  const [assignments, stays] = await Promise.all([
    db.assignment.findMany({
      where: { team: { companyId, active: true }, date: { gte: from, lte: to }, status: { not: "REFUSED" } },
      select: { teamId: true, date: true, worksiteId: true },
    }),
    db.accommodation.findMany({
      where: { companyId, status: { not: "CANCELLED" }, startDate: { lte: to }, endDate: { gte: from } },
      select: { teamId: true, startDate: true, endDate: true },
    }),
  ])
  if (assignments.length === 0) return { needs: [], unlocatedWorksites: 0, depotKnown: true }

  const worksiteIds = [...new Set(assignments.map((a) => a.worksiteId))]
  const worksites = await db.worksite.findMany({
    where: { id: { in: worksiteIds }, companyId },
    select: { id: true, name: true, address: true, latitude: true, longitude: true },
  })

  // Chantiers pas encore situés : position cherchée au passage, puis enregistrée.
  const missing = worksites.filter((w) => (w.latitude === null || w.longitude === null) && w.address?.trim()).slice(0, HOUSING_NEED_GEOCODE_PER_CALL)
  const found = await Promise.all(missing.map((w) => geocoder.geocodeAddress(w.address!)))
  await Promise.all(
    missing.map(async (w, i) => {
      const pos = found[i]
      if (!pos) return
      w.latitude = pos.latitude
      w.longitude = pos.longitude
      await db.worksite.updateMany({ where: { id: w.id, companyId }, data: { latitude: pos.latitude, longitude: pos.longitude } })
    }),
  )
  const byId = new Map(worksites.map((w) => [w.id, w]))
  const position = (id: string): LatLng | null => {
    const w = byId.get(id)
    return w && w.latitude !== null && w.longitude !== null ? { latitude: w.latitude, longitude: w.longitude } : null
  }

  const spans = findHousingNeeds({
    depot,
    days: assignments.map((a) => ({ teamId: a.teamId, date: isoUtc(a.date), worksiteId: a.worksiteId, position: position(a.worksiteId) })),
    stays: stays.map((s) => ({ teamId: s.teamId, start: isoUtc(s.startDate), end: isoUtc(s.endDate) })),
  })
  const unlocatedWorksites = worksites.filter((w) => w.latitude === null || w.longitude === null).length
  if (spans.length === 0) return { needs: [], unlocatedWorksites, depotKnown: true }

  const teamIds = [...new Set(spans.map((s) => s.teamId))]
  const [teams, places] = await Promise.all([
    db.team.findMany({
      where: { id: { in: teamIds }, companyId },
      select: { id: true, name: true, _count: { select: { members: { where: { leftAt: null } } } } },
    }),
    db.housingPlace.findMany({
      where: { companyId, latitude: { not: null }, longitude: { not: null } },
      select: { id: true, name: true, city: true, latitude: true, longitude: true },
    }),
  ])
  const teamById = new Map(teams.map((t) => [t.id, t]))

  const needs: HousingNeed[] = spans.map((s) => {
    const w = byId.get(s.worksiteId)!
    const team = teamById.get(s.teamId)
    const people = Math.max(1, team?._count.members ?? 1)
    const target = position(s.worksiteId)!
    const near = places
      .map((p) => ({ id: p.id, name: p.name, city: p.city, distanceKm: Math.round(distanceKm(target, { latitude: p.latitude!, longitude: p.longitude! }) * 10) / 10 }))
      .filter((p) => p.distanceKm <= HOUSING_SUGGESTION_RADIUS_KM)
      .sort((a, b) => a.distanceKm - b.distanceKm)
    const address = w.address?.trim() || w.name
    return {
      ...s,
      teamName: team?.name.trim() || "Équipe",
      people,
      worksiteName: w.name,
      worksiteAddress: address,
      bookingUrl: buildBookingSearchUrl({
        destination: address,
        checkin: new Date(`${s.from}T00:00:00Z`),
        checkout: new Date(`${s.to}T00:00:00Z`),
        adults: people,
        rooms: Math.ceil(people / 2),
      }),
      nearestPlace: near[0] ?? null,
      nearbyPlaces: near.length,
    }
  })
  return { needs, unlocatedWorksites, depotKnown: true }
}
