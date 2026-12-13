// Coût des logements réparti par chantier, nuit par nuit.
// Le prix d'un séjour est divisé par son nombre de nuits ; chaque nuit va au chantier où l'équipe
// travaille ce jour-là (partagée à parts égales s'il y en a plusieurs). Une nuit sans chantier
// prévu reste « sans chantier ». Calcul en centimes, sans perte d'arrondi.

import type { PrismaClient } from "@prisma/client"

export interface CostStayInput {
  teamId: string
  start: string // AAAA-MM-JJ, arrivée
  end: string // AAAA-MM-JJ, départ (nuit non comprise)
  totalPriceCents: number
}

export interface CostWorkDay {
  teamId: string
  date: string
  worksiteId: string
}

export const NO_WORKSITE = "__sans_chantier__"

const nextDay = (iso: string) => {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}

/** Parts entières qui somment exactement à `total`. */
function split(total: number, parts: number): number[] {
  const base = Math.floor(total / parts)
  const out = Array<number>(parts).fill(base)
  for (let i = 0; i < total - base * parts; i++) out[i]++
  return out
}

/**
 * Renvoie, pour chaque mois « AAAA-MM » et chaque chantier (ou NO_WORKSITE), le coût en centimes.
 * Seules les nuits dont la date est dans `months` sont comptées.
 */
export function allocateStayCosts(input: {
  stays: CostStayInput[]
  days: CostWorkDay[]
  months: string[]
}): Map<string, Map<string, number>> {
  const worksitesByTeamDay = new Map<string, string[]>()
  for (const d of input.days) {
    const key = `${d.teamId}|${d.date}`
    const list = worksitesByTeamDay.get(key) ?? []
    if (!list.includes(d.worksiteId)) list.push(d.worksiteId)
    worksitesByTeamDay.set(key, list)
  }
  const months = new Set(input.months)
  const result = new Map<string, Map<string, number>>(input.months.map((m) => [m, new Map()]))

  for (const s of input.stays) {
    const nights: string[] = []
    for (let d = s.start; d < s.end; d = nextDay(d)) nights.push(d)
    if (nights.length === 0) nights.push(s.start)
    const perNight = split(s.totalPriceCents, nights.length)
    nights.forEach((night, i) => {
      const month = night.slice(0, 7)
      if (!months.has(month)) return
      const sites = [...(worksitesByTeamDay.get(`${s.teamId}|${night}`) ?? [])].sort()
      const targets = sites.length > 0 ? sites : [NO_WORKSITE]
      const shares = split(perNight[i], targets.length)
      const bucket = result.get(month)!
      targets.forEach((w, j) => bucket.set(w, (bucket.get(w) ?? 0) + shares[j]))
    })
  }
  return result
}

export interface WorksiteCostRow {
  worksiteId: string | null
  name: string
  /** Centimes par mois, dans l'ordre de `months`. */
  cents: number[]
  totalCents: number
}

export interface HousingCostByWorksite {
  months: string[]
  rows: WorksiteCostRow[]
  /** Séjours de la période sans prix saisi (non comptés). */
  staysWithoutPrice: number
}

type Db = Pick<PrismaClient, "accommodation" | "assignment" | "worksite">

const isoUtc = (d: Date) => d.toISOString().slice(0, 10)

/** Mois précédent et mois en cours. */
export async function loadHousingCostByWorksite(db: Db, companyId: string, today: Date): Promise<HousingCostByWorksite> {
  const y = today.getFullYear()
  const m = today.getMonth()
  const from = new Date(Date.UTC(y, m - 1, 1))
  const to = new Date(Date.UTC(y, m + 1, 0))
  const months = [isoUtc(from).slice(0, 7), isoUtc(new Date(Date.UTC(y, m, 1))).slice(0, 7)]

  const stays = await db.accommodation.findMany({
    where: { companyId, status: { not: "CANCELLED" }, startDate: { lte: to }, endDate: { gt: from } },
    select: { teamId: true, startDate: true, endDate: true, totalPriceCents: true },
  })
  const priced = stays.filter((s) => s.totalPriceCents != null)
  const staysWithoutPrice = stays.length - priced.length
  if (priced.length === 0) return { months, rows: [], staysWithoutPrice }

  const teamIds = [...new Set(priced.map((s) => s.teamId))]
  const assignments = await db.assignment.findMany({
    where: { teamId: { in: teamIds }, team: { companyId }, date: { gte: from, lte: to }, status: { not: "REFUSED" } },
    select: { teamId: true, date: true, worksiteId: true },
  })

  const allocation = allocateStayCosts({
    months,
    stays: priced.map((s) => ({ teamId: s.teamId, start: isoUtc(s.startDate), end: isoUtc(s.endDate), totalPriceCents: s.totalPriceCents! })),
    days: assignments.map((a) => ({ teamId: a.teamId, date: isoUtc(a.date), worksiteId: a.worksiteId })),
  })

  const ids = new Set<string>()
  for (const bucket of allocation.values()) for (const id of bucket.keys()) if (id !== NO_WORKSITE) ids.add(id)
  const worksites = ids.size === 0 ? [] : await db.worksite.findMany({
    where: { id: { in: [...ids] }, companyId },
    select: { id: true, name: true },
  })
  const nameById = new Map(worksites.map((w) => [w.id, w.name]))

  const rows: WorksiteCostRow[] = []
  for (const id of [...ids, NO_WORKSITE]) {
    const cents = months.map((mo) => allocation.get(mo)?.get(id) ?? 0)
    const totalCents = cents.reduce((a, b) => a + b, 0)
    if (totalCents === 0) continue
    rows.push({
      worksiteId: id === NO_WORKSITE ? null : id,
      name: id === NO_WORKSITE ? "Nuits sans chantier prévu" : nameById.get(id) ?? "Chantier",
      cents,
      totalCents,
    })
  }
  rows.sort((a, b) => (a.worksiteId === null ? 1 : b.worksiteId === null ? -1 : b.totalCents - a.totalCents))
  return { months, rows, staysWithoutPrice }
}

// ── Coût logement d'un seul chantier (fiche chantier) ────────────────────────

export interface WorksiteStayInput {
  teamId: string
  start: string
  end: string
  totalPriceCents: number | null
}

export interface WorksiteHousingCost {
  /** Part des prix des séjours imputée à ce chantier, en centimes. */
  cents: number
  /** Nuits passées par une équipe pour ce chantier (avec ou sans prix). */
  nights: number
  /** Séjours qui ont au moins une nuit pour ce chantier. */
  stays: number
  /** Parmi eux, ceux sans prix saisi (non comptés dans `cents`). */
  staysWithoutPrice: number
}

/** Même règle que le tableau par chantier : chaque nuit va au chantier du jour, partagée s'il y en a plusieurs. */
export function worksiteStayCost(input: { worksiteId: string; stays: WorksiteStayInput[]; days: CostWorkDay[] }): WorksiteHousingCost {
  const worksitesByTeamDay = new Map<string, string[]>()
  for (const d of input.days) {
    const key = `${d.teamId}|${d.date}`
    const list = worksitesByTeamDay.get(key) ?? []
    if (!list.includes(d.worksiteId)) list.push(d.worksiteId)
    worksitesByTeamDay.set(key, list)
  }
  const out: WorksiteHousingCost = { cents: 0, nights: 0, stays: 0, staysWithoutPrice: 0 }
  for (const s of input.stays) {
    const nights: string[] = []
    for (let d = s.start; d < s.end; d = nextDay(d)) nights.push(d)
    if (nights.length === 0) nights.push(s.start)
    const perNight = s.totalPriceCents != null ? split(s.totalPriceCents, nights.length) : null
    let used = false
    nights.forEach((night, i) => {
      const sites = [...(worksitesByTeamDay.get(`${s.teamId}|${night}`) ?? [])].sort()
      const idx = sites.indexOf(input.worksiteId)
      if (idx < 0) return
      used = true
      out.nights++
      if (perNight) out.cents += split(perNight[i], sites.length)[idx]
    })
    if (used) {
      out.stays++
      if (!perNight) out.staysWithoutPrice++
    }
  }
  return out
}

/** Séjours des équipes affectées au chantier, sur toute la durée de leurs affectations. */
export async function loadWorksiteHousingCost(db: Db, companyId: string, worksiteId: string): Promise<WorksiteHousingCost> {
  const own = await db.assignment.findMany({
    where: { worksiteId, worksite: { companyId }, status: { not: "REFUSED" } },
    select: { teamId: true, date: true },
  })
  const empty = { cents: 0, nights: 0, stays: 0, staysWithoutPrice: 0 }
  if (own.length === 0) return empty
  const teamIds = [...new Set(own.map((a) => a.teamId))]
  const times = own.map((a) => a.date.getTime())
  const from = new Date(Math.min(...times))
  const to = new Date(Math.max(...times))

  const stays = await db.accommodation.findMany({
    where: { companyId, teamId: { in: teamIds }, status: { not: "CANCELLED" }, startDate: { lte: to }, endDate: { gt: from } },
    select: { teamId: true, startDate: true, endDate: true, totalPriceCents: true },
  })
  if (stays.length === 0) return empty
  const spanFrom = new Date(Math.min(...stays.map((s) => s.startDate.getTime())))
  const spanTo = new Date(Math.max(...stays.map((s) => s.endDate.getTime())))
  const days = await db.assignment.findMany({
    where: { teamId: { in: teamIds }, team: { companyId }, date: { gte: spanFrom, lte: spanTo }, status: { not: "REFUSED" } },
    select: { teamId: true, date: true, worksiteId: true },
  })
  return worksiteStayCost({
    worksiteId,
    stays: stays.map((s) => ({ teamId: s.teamId, start: isoUtc(s.startDate), end: isoUtc(s.endDate), totalPriceCents: s.totalPriceCents })),
    days: days.map((a) => ({ teamId: a.teamId, date: isoUtc(a.date), worksiteId: a.worksiteId })),
  })
}
