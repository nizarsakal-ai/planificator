// Séjours réservés qui ne servent peut-être plus : sur ses nuits des deux prochaines semaines,
// l'équipe n'a aucun chantier prévu, ou seulement des chantiers loin du logement.
// Logique pure. Dans le doute (logement ou chantier pas situé), on ne signale rien.

import { distanceKm, type LatLng } from "./housing-geo"

/** Au-delà de cette distance entre le logement et le chantier, le séjour est jugé mal placé. */
export const STAY_CHECK_MAX_KM = 50

export interface CheckStay {
  id: string
  teamId: string
  start: string // AAAA-MM-JJ, arrivée
  end: string // AAAA-MM-JJ, départ (nuit non comprise)
  label: string
  position: LatLng | null
  freeCancellationUntil: string | null
}

export interface CheckWorkDay {
  teamId: string
  date: string
  worksiteName: string
  position: LatLng | null
}

export type StayCheckReason = "no-work" | "far"

export interface StayToCheck {
  id: string
  teamId: string
  label: string
  start: string
  end: string
  reason: StayCheckReason
  /** Nuits regardées (dans la fenêtre). */
  nights: number
  /** Pour « far » : chantier le plus proche du logement et sa distance. */
  nearestWorksite: { name: string; distanceKm: number } | null
  /** Date limite encore à venir (aujourd'hui compris), sinon null. */
  freeCancellationUntil: string | null
}

const nextDay = (iso: string) => {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}

export function findStaysToCheck(input: {
  stays: CheckStay[]
  days: CheckWorkDay[]
  /** Fenêtre regardée, bornes comprises. */
  from: string
  to: string
  maxKm?: number
}): StayToCheck[] {
  const maxKm = input.maxKm ?? STAY_CHECK_MAX_KM
  const byTeamDay = new Map<string, CheckWorkDay[]>()
  for (const d of input.days) {
    const key = `${d.teamId}|${d.date}`
    byTeamDay.set(key, [...(byTeamDay.get(key) ?? []), d])
  }

  const out: StayToCheck[] = []
  for (const s of input.stays) {
    const nights: string[] = []
    for (let d = s.start > input.from ? s.start : input.from; d < s.end && d <= input.to; d = nextDay(d)) nights.push(d)
    if (nights.length === 0) continue

    const work = nights.flatMap((n) => byTeamDay.get(`${s.teamId}|${n}`) ?? [])
    const free = s.freeCancellationUntil && s.freeCancellationUntil >= input.from ? s.freeCancellationUntil : null
    const base = { id: s.id, teamId: s.teamId, label: s.label, start: s.start, end: s.end, nights: nights.length, freeCancellationUntil: free }

    if (work.length === 0) {
      out.push({ ...base, reason: "no-work", nearestWorksite: null })
      continue
    }
    if (!s.position) continue
    // Un chantier non situé pourrait être tout près : pas d'alerte.
    if (work.some((w) => !w.position)) continue
    let nearest: { name: string; distanceKm: number } | null = null
    for (const w of work) {
      const km = Math.round(distanceKm(s.position, w.position!) * 10) / 10
      if (!nearest || km < nearest.distanceKm) nearest = { name: w.worksiteName, distanceKm: km }
    }
    if (nearest && nearest.distanceKm > maxKm) out.push({ ...base, reason: "far", nearestWorksite: nearest })
  }
  return out.sort((a, b) => a.start.localeCompare(b.start) || a.label.localeCompare(b.label))
}
