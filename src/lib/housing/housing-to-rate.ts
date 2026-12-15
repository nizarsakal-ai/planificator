// Logements du carnet à noter : séjours terminés récemment dans un lieu encore sans note.

export interface StayForRating {
  endDate: Date
  status: string
  team: { name: string } | null
  housingPlace: { id: string; name: string | null; address: string; city: string | null; rating: number | null } | null
}

export interface PlaceToRate {
  id: string
  label: string
  city: string | null
  lastTeam: string | null
  lastEnd: string
}

const DAY_MS = 86_400_000

/** Lieux sans note où un séjour s'est terminé dans les `windowDays` derniers jours, le plus récent d'abord. */
export function placesToRate(stays: StayForRating[], today: Date, windowDays = 60, limit = 5): PlaceToRate[] {
  const end = today.getTime()
  const start = end - windowDays * DAY_MS
  const byPlace = new Map<string, PlaceToRate & { t: number }>()
  for (const s of stays) {
    const p = s.housingPlace
    if (!p || p.rating !== null || s.status === "CANCELLED") continue
    const t = s.endDate.getTime()
    if (t > end || t < start) continue
    const prev = byPlace.get(p.id)
    if (prev && prev.t >= t) continue
    byPlace.set(p.id, {
      id: p.id,
      label: p.name?.trim() || p.address,
      city: p.city,
      lastTeam: s.team?.name ?? null,
      lastEnd: s.endDate.toISOString().slice(0, 10),
      t,
    })
  }
  return [...byPlace.values()]
    .sort((a, b) => b.t - a.t)
    .slice(0, limit)
    .map(({ t: _t, ...rest }) => rest)
}

/** Note valide : entier de 1 à 5. */
export function parseRating(value: unknown): number | null {
  const n = typeof value === "number" ? value : Number(value)
  return Number.isInteger(n) && n >= 1 && n <= 5 ? n : null
}
