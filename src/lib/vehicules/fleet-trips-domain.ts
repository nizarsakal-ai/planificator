/**
 * Trajets des camions déduits du planning : règle pure (aucune base, aucun réseau).
 *
 * Personne ne saisit de départ ni d'arrivée. Pour chaque jour, on sait où l'équipe du camion travaille (planning) et où elle
 * dort (logements) : le trajet du jour va du lieu de la nuit précédente au chantier, puis au lieu de la nuit suivante.
 * Déplacer ou annuler un chantier, ou changer un logement, change donc les kilomètres sans autre action.
 *
 * Où dort l'équipe :
 *   - dans le logement réservé qui couvre la nuit ;
 *   - sinon sur place, si le chantier est loin et qu'elle retravaille loin le lendemain (logement non enregistré) ;
 *   - sinon elle rentre au dépôt.
 */
import { crowFlightKm, type DistanceSource, type Point, type TruckTeamPeriod, parisDay } from "./planned-mileage-domain"

/** Au-delà de cette distance du dépôt, à vol d'oiseau, l'équipe dort sur place (même seuil que l'alerte logements). */
export const FAR_WORKSITE_KM = 100
/** Écart plausible entre kilomètres réels (compteur) et calculés : au-delà, le relevé est signalé et ignoré. */
export const REAL_KM_RATIO_MIN = 0.5
export const REAL_KM_RATIO_MAX = 2
/** En dessous, l'écart entre deux relevés ne dit rien de fiable. */
export const REAL_KM_MIN_PLANNED = 200

export interface TripPlace { key: string; point: Point }
export interface TripWorkDay { day: string; worksiteId: string }
/** Nuits du jour `start` inclus au jour `end` exclu. */
export interface TripStay { start: string; end: string; place: TripPlace }
export interface TripLeg { from: TripPlace; to: TripPlace }
export interface TripDay { day: string; worksiteId: string; works: boolean; legs: TripLeg[] }

export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)

/** Équipe du camion un jour donné : la période commencée en dernier l'emporte le jour d'un changement. */
export function teamOnDay(periods: readonly TruckTeamPeriod[], day: string): string | null {
  let best: TruckTeamPeriod | null = null
  for (const p of periods) {
    if (parisDay(p.startedAt) > day || (p.endedAt && parisDay(p.endedAt) < day)) continue
    if (!best || p.startedAt > best.startedAt) best = p
  }
  return best?.teamId ?? null
}

/** Trajets de chaque jour entre `from` et `to`. Un chantier sans position est ignoré (signalé par l'appelant). */
export function planTrips(input: {
  days: readonly TripWorkDay[]
  stays: readonly TripStay[]
  sites: ReadonlyMap<string, TripPlace>
  depot: TripPlace
  from: string
  to: string
}): TripDay[] {
  const work = new Map(input.days.filter((d) => input.sites.has(d.worksiteId)).map((d) => [d.day, d.worksiteId]))
  const isFar = (worksiteId: string | undefined) => !!worksiteId && crowFlightKm(input.depot.point, input.sites.get(worksiteId)!.point) > FAR_WORKSITE_KM
  const nightAfter = (day: string): TripPlace => {
    const stay = input.stays.filter((s) => s.start <= day && day < s.end).sort((a, b) => b.start.localeCompare(a.start))[0]
    if (stay) return stay.place
    const today = work.get(day)
    if (isFar(today) && isFar(work.get(addDays(day, 1)))) return input.sites.get(today!)!
    return input.depot
  }
  const out: TripDay[] = []
  let night = nightAfter(addDays(input.from, -1))
  let lastWorksite: string | null = null
  for (let day = input.from; day <= input.to; day = addDays(day, 1)) {
    const site = work.get(day)
    const next = nightAfter(day)
    const stops = [night, ...(site ? [input.sites.get(site)!] : []), next]
    const legs = stops.slice(1).flatMap((to, i) => (stops[i].key === to.key ? [] : [{ from: stops[i], to }]))
    if (site || legs.length > 0) {
      // Jour de route sans travail : à l'aller, compté sur le prochain chantier ; au retour, sur le dernier.
      const upcoming = () => [...work.entries()].filter(([d]) => d > day).sort(([a], [b]) => a.localeCompare(b))[0]?.[1]
      const worksiteId = site ?? (next.key === input.depot.key ? lastWorksite ?? upcoming() : upcoming() ?? lastWorksite)
      if (worksiteId) out.push({ day, worksiteId, works: !!site, legs })
    }
    if (site) lastWorksite = site
    night = next
  }
  return out
}

export const legKey = (leg: TripLeg) => [leg.from.key, leg.to.key].sort().join("|")

export interface DayKm { day: string; worksiteId: string; works: boolean; km: number; approximate: boolean }

export function tripKm(days: readonly TripDay[], distances: ReadonlyMap<string, { km: number; source: DistanceSource }>): DayKm[] {
  return days.map((d) => {
    let km = 0, approximate = false
    for (const leg of d.legs) {
      const x = distances.get(legKey(leg))
      if (!x) { approximate = true; continue }
      km += x.km
      if (x.source !== "ROUTE") approximate = true
    }
    return { day: d.day, worksiteId: d.worksiteId, works: d.works, km, approximate }
  })
}

export interface OdometerReading { day: string; km: number }

/**
 * Recale les kilomètres calculés sur le compteur, entre deux relevés successifs. Facultatif : sans relevé, rien ne change.
 * `suspicious` : dernier écart trop grand pour être vrai (compteur mal noté, ou gros trajet hors planning) ; il est ignoré.
 */
export function applyOdometer(days: readonly DayKm[], readings: readonly OdometerReading[]): { days: DayKm[]; measured: Set<string>; suspicious: OdometerReading | null } {
  const sorted = [...readings].sort((a, b) => a.day.localeCompare(b.day) || a.km - b.km)
  const ratio = new Map<string, number>()
  let suspicious: OdometerReading | null = null
  for (let i = 1; i < sorted.length; i++) {
    const a = sorted[i - 1], b = sorted[i]
    if (a.day === b.day) continue
    const inside = days.filter((d) => d.day > a.day && d.day <= b.day)
    const planned = inside.reduce((s, d) => s + d.km, 0)
    if (planned < REAL_KM_MIN_PLANNED) continue
    const r = (b.km - a.km) / planned
    if (r < REAL_KM_RATIO_MIN || r > REAL_KM_RATIO_MAX) { suspicious = b; continue }
    suspicious = null
    for (const d of inside) ratio.set(d.day, r)
  }
  return { days: days.map((d) => ({ ...d, km: d.km * (ratio.get(d.day) ?? 1) })), measured: new Set(ratio.keys()), suspicious }
}

export type FleetPeriodKey = "semaine" | "mois" | "mois-dernier"
export const FLEET_PERIODS: readonly { key: FleetPeriodKey; label: string }[] = [
  { key: "semaine", label: "Cette semaine" }, { key: "mois", label: "Ce mois" }, { key: "mois-dernier", label: "Mois dernier" },
]

/** Semaine du lundi au dimanche, ou mois civil. */
export function fleetPeriod(raw: unknown, today: string): { key: FleetPeriodKey; from: string; to: string } {
  const key = FLEET_PERIODS.find((p) => p.key === raw)?.key ?? "semaine"
  if (key === "semaine") {
    const weekday = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7
    const from = addDays(today, -weekday)
    return { key, from, to: addDays(from, 6) }
  }
  const [y, m] = today.split("-").map(Number)
  const shift = key === "mois" ? 0 : -1
  const day = (monthIndex: number, d: number) => new Date(Date.UTC(y, monthIndex, d)).toISOString().slice(0, 10)
  return { key, from: day(m - 1 + shift, 1), to: day(m + shift, 0) }
}
