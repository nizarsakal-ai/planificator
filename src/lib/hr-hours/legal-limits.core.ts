/**
 * Heures RH, lot 34 — durées maximales et repos quotidien dans le planning (cas limite « dépassement d'heures » du
 * parcours F03 de la recon). Règles pures, information seule : rien n'est refusé ni bloqué.
 *  - 10 h de travail effectif au plus par jour (C. trav. L3121-18), comptées sur le jour où chaque créneau commence ;
 *  - 48 h au plus sur la semaine (L3121-20) ;
 *  - 11 h de repos consécutif au moins entre deux journées (L3131-1) : l'écart entre la fin du dernier créneau d'un
 *    jour et le début du premier créneau d'un jour suivant. Deux créneaux du même jour (journée coupée) ne comptent pas.
 * Les dérogations prévues par accord ou par la convention (12 h par jour, repos réduit) ne sont pas prises en compte :
 * le signalement reste une alerte à lire par le responsable.
 */

export const MAX_DAILY_WORK_MINUTES = 10 * 60
export const MAX_WEEKLY_WORK_MINUTES = 48 * 60
export const MIN_DAILY_REST_MINUTES = 11 * 60

export interface TimedShift {
  id: string
  employeeId: string
  /** Jour local (« AAAA-MM-JJ ») où commence le créneau. */
  day: string
  startMs: number
  endMs: number
  workMinutes: number
}

export interface LegalAlerts {
  /** Créneaux d'un jour où le salarié dépasse 10 h de travail. */
  longDay: Set<string>
  /** Créneaux qui commencent moins de 11 h après la fin de la journée précédente du salarié. */
  shortRest: Set<string>
  /** Salariés dont la semaine dépasse 48 h. */
  longWeek: Set<string>
}

/**
 * `week` : créneaux de la semaine affichée. `before` : créneaux qui finissent juste avant la semaine (ils ne servent
 * qu'au calcul du repos du premier jour, jamais aux totaux).
 */
export function legalAlerts(week: readonly TimedShift[], before: readonly TimedShift[] = []): LegalAlerts {
  const longDay = new Set<string>(), shortRest = new Set<string>(), longWeek = new Set<string>()
  const perDay = new Map<string, TimedShift[]>(), perWeek = new Map<string, number>()
  for (const s of week) {
    const key = `${s.employeeId}|${s.day}`
    perDay.set(key, [...(perDay.get(key) ?? []), s])
    perWeek.set(s.employeeId, (perWeek.get(s.employeeId) ?? 0) + Math.max(0, s.workMinutes))
  }
  for (const list of perDay.values()) if (list.reduce((n, s) => n + Math.max(0, s.workMinutes), 0) > MAX_DAILY_WORK_MINUTES) for (const s of list) longDay.add(s.id)
  for (const [employeeId, total] of perWeek) if (total > MAX_WEEKLY_WORK_MINUTES) longWeek.add(employeeId)

  const weekIds = new Set(week.map((s) => s.id))
  const perEmployee = new Map<string, TimedShift[]>()
  for (const s of [...before, ...week]) perEmployee.set(s.employeeId, [...(perEmployee.get(s.employeeId) ?? []), s])
  for (const list of perEmployee.values()) {
    list.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs)
    // Fin la plus tardive de chaque jour déjà vu : le repos se mesure depuis la fin de la journée précédente.
    let lastDay: string | null = null, lastDayEnd = -Infinity, prevDayEnd = -Infinity
    for (const s of list) {
      if (s.day !== lastDay) { prevDayEnd = lastDayEnd; lastDay = s.day }
      if (weekIds.has(s.id) && prevDayEnd > -Infinity) {
        const rest = (s.startMs - prevDayEnd) / 60_000
        if (rest < MIN_DAILY_REST_MINUTES) shortRest.add(s.id)
      }
      lastDayEnd = Math.max(lastDayEnd, s.endMs)
    }
  }
  return { longDay, shortRest, longWeek }
}

export function legalAlertsLabel(a: LegalAlerts): string | null {
  const parts: string[] = []
  const days = a.longDay.size, rests = a.shortRest.size, weeks = a.longWeek.size
  if (days > 0) parts.push(`${days} créneau${days > 1 ? "x" : ""} sur une journée de plus de 10 h`)
  if (rests > 0) parts.push(`${rests} créneau${rests > 1 ? "x" : ""} avec moins de 11 h de repos depuis la journée précédente`)
  if (weeks > 0) parts.push(`${weeks} salarié${weeks > 1 ? "s" : ""} au-delà de 48 h sur la semaine`)
  return parts.length === 0 ? null : `À vérifier avant publication : ${parts.join(" ; ")}. Limites légales hors dérogation par accord ou convention.`
}
