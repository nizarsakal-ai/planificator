/**
 * Heures RH, lot 34 — durées maximales et repos quotidien dans le planning (cas limite « dépassement d'heures » du
 * parcours F03 de la recon). Règles pures, information seule : rien n'est refusé ni bloqué.
 *  - 10 h de travail effectif au plus par jour (C. trav. L3121-18), comptées sur le jour où chaque créneau commence ;
 *  - 48 h au plus sur la semaine (L3121-20) ;
 *  - 11 h de repos consécutif au moins entre deux journées (L3131-1) : l'écart entre la fin du dernier créneau d'un
 *    jour et le début du premier créneau d'un jour suivant. Deux créneaux du même jour (journée coupée) ne comptent pas.
 * Lot 35 — repos hebdomadaire :
 *  - 35 h de repos consécutif au moins dans la semaine civile affichée (24 h de L3132-2 plus les 11 h de L3131-1),
 *    mesurées du lundi 0 h au lundi suivant 0 h, heure de la société ; un créneau de la semaine d'avant qui déborde
 *    sur le lundi occupe ce temps ;
 *  - 6 jours de travail au plus par semaine (L3132-1).
 * Lot 36 — durée moyenne :
 *  - 44 h en moyenne au plus sur 12 semaines consécutives (L3121-22), vérifiée sur la semaine affichée et les 11
 *    précédentes : total des heures de travail planifiées divisé par 12 (une semaine sans créneau compte pour 0 h).
 * Lot 37 — temps partiel (contrat de moins de 35 h) :
 *  - heures complémentaires au-delà du plafond réglé pour la société : un dixième de la durée du contrat (L3123-28),
 *    ou un tiers si la convention ou un accord le prévoit (L3123-20) ;
 *  - heures planifiées qui atteignent 35 h : les heures complémentaires ne peuvent pas porter la durée du travail au
 *    niveau de la durée légale (L3123-9).
 * Lot 38 — pause :
 *  - dès 6 h de travail d'affilée, une pause de 20 min au moins (L3121-16). Les créneaux d'un salarié séparés de moins
 *    de 20 min forment un seul bloc ; un bloc de 6 h de travail ou plus dont aucun créneau n'a une pause saisie de
 *    20 min est signalé (l'heure de la pause dans le créneau n'est pas connue).
 * Lot 39 — travail de nuit :
 *  - est travailleur de nuit, sur la semaine affichée, le salarié qui a au moins 3 h de travail dans la plage de nuit
 *    de la société au moins 2 jours (L3122-5) ; la plage est celle réglée au lot 24 (21 h – 6 h par défaut) ;
 *  - un travailleur de nuit ne travaille pas plus de 8 h par jour (L3122-6) : ses créneaux d'un jour de plus de 8 h
 *    sont signalés (jour où commence le créneau, comme au lot 34).
 * Lot 62 — travailleur de nuit sur 12 mois :
 *  - l'est aussi le salarié qui a au moins 270 h de travail dans la plage de nuit sur les 12 mois consécutifs qui
 *    finissent avec la semaine affichée (L3122-23, règle supplétive) ; pour lui, seuls les jours de plus de 8 h qui
 *    comprennent du travail de nuit sont signalés.
 * Lot 40 — coupures d'un temps partiel :
 *  - au plus une interruption d'activité par jour, de 2 h au plus (L3123-30, sauf accord de branche) : l'écart entre
 *    deux créneaux d'un même jour (jour où commence le créneau) ; la pause saisie dans un créneau n'est pas une coupure.
 * Lot 41 — temps partiel court et 1er mai :
 *  - contrat à temps partiel de moins de 24 h par semaine (L3123-27) : repère neutre, car la durée est permise sur
 *    demande écrite et motivée du salarié ou par accord de branche (L3123-7) ;
 *  - créneau qui commence un 1er mai : jour chômé (L3133-4), sauf activités qui ne peuvent pas s'interrompre, et payé
 *    double s'il est travaillé (L3133-6).
 * Les dérogations prévues par accord ou par la convention (12 h par jour, repos réduit) ne sont pas prises en compte :
 * le signalement reste une alerte à lire par le responsable.
 */

import { LEGAL_WEEK_MINUTES, addDays, isMayDay, minutesByLocalDay, splitComplementaryWeek, splitWeekExtra } from "@/lib/hr-hours/hr-hours.core"
import { LEGAL_HOURS_RULES, type HoursRules } from "@/lib/hr-hours/hours-rules.core"

export const MAX_DAILY_WORK_MINUTES = 10 * 60
export const MAX_WEEKLY_WORK_MINUTES = 48 * 60
export const MIN_DAILY_REST_MINUTES = 11 * 60
export const MIN_WEEKLY_REST_MINUTES = 35 * 60
export const MAX_WORKED_DAYS = 6
export const MAX_AVERAGE_WEEKLY_MINUTES = 44 * 60
export const AVERAGE_WEEKS = 12
export const NIGHT_WORKER_MIN_NIGHT_MINUTES = 3 * 60
export const NIGHT_WORKER_MIN_DAYS = 2
export const MAX_NIGHT_WORKER_DAILY_MINUTES = 8 * 60
export const NIGHT_WORKER_YEAR_MINUTES = 270 * 60
export const MAX_PART_TIME_INTERRUPTIONS = 1
export const MAX_PART_TIME_INTERRUPTION_MINUTES = 2 * 60
export const MIN_PART_TIME_WEEKLY_MINUTES = 24 * 60
export const BREAK_AFTER_MINUTES = 6 * 60
export const MIN_BREAK_MINUTES = 20

export interface TimedShift {
  id: string
  employeeId: string
  /** Jour local (« AAAA-MM-JJ ») où commence le créneau. */
  day: string
  startMs: number
  endMs: number
  workMinutes: number
  /** Pause saisie sur le créneau, en minutes (lot 38) ; absente : 0. */
  breakMinutes?: number
}

export interface LegalAlerts {
  /** Créneaux d'un jour où le salarié dépasse 10 h de travail. */
  longDay: Set<string>
  /** Créneaux qui commencent moins de 11 h après la fin de la journée précédente du salarié. */
  shortRest: Set<string>
  /** Salariés dont la semaine dépasse 48 h. */
  longWeek: Set<string>
  /** Salariés sans 35 h de repos d'affilée dans la semaine (calculé seulement si les bornes de la semaine sont données). */
  noWeeklyRest: Set<string>
  /** Salariés qui travaillent les 7 jours de la semaine. */
  sevenDays: Set<string>
  /** Salariés au-delà de 44 h en moyenne sur 12 semaines, avec leur moyenne hebdomadaire en minutes. */
  longAverage: Map<string, number>
  /** Créneaux d'un bloc de 6 h de travail ou plus sans pause de 20 min (lot 38). */
  noBreak: Set<string>
}

/** Bornes de la semaine affichée, en millisecondes : [lundi 0 h, lundi suivant 0 h[. */
export interface WeekBounds {
  fromMs: number
  toMs: number
  /**
   * Lot 59 : portée, en minutes, du regard avant et après la semaine pour le repos de 35 h. Un repos à cheval sur deux
   * semaines compte en entier s'il a au moins 24 h dans la semaine. Absente : repos cherché dans la semaine seule.
   */
  restReachMinutes?: number
}

/** Lot 59 : part minimale du repos hebdomadaire dans la semaine elle-même (le jour de repos de 24 h). */
export const MIN_WEEKLY_REST_IN_WEEK_MINUTES = 24 * 60

/**
 * `week` : créneaux de la semaine affichée. `before` : créneaux qui finissent juste avant la semaine (ils ne servent
 * qu'au calcul du repos du premier jour, jamais aux totaux).
 */
/**
 * `twelveWeeks` : minutes de travail planifiées par salarié sur la semaine affichée et les 11 précédentes (lot 36) ;
 * seuls les salariés qui ont un créneau dans la semaine affichée sont regardés.
 */
/** Lot 59 : `after` = créneaux qui commencent juste après la semaine (repos de 35 h à cheval, jamais les totaux). */
export function legalAlerts(week: readonly TimedShift[], before: readonly TimedShift[] = [], bounds?: WeekBounds, twelveWeeks?: ReadonlyMap<string, number>, after: readonly TimedShift[] = []): LegalAlerts {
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
  const sevenDays = new Set<string>()
  const daysWorked = new Map<string, Set<string>>()
  for (const s of week) daysWorked.set(s.employeeId, (daysWorked.get(s.employeeId) ?? new Set()).add(s.day))
  for (const [employeeId, days] of daysWorked) if (days.size > MAX_WORKED_DAYS) sevenDays.add(employeeId)

  const noWeeklyRest = new Set<string>()
  if (bounds && bounds.toMs > bounds.fromMs) {
    for (const employeeId of daysWorked.keys()) {
      const around = [...(perEmployee.get(employeeId) ?? []), ...after.filter((s) => s.employeeId === employeeId)]
      if (longestRestMinutes(around, bounds) < MIN_WEEKLY_REST_MINUTES) noWeeklyRest.add(employeeId)
    }
  }
  const longAverage = new Map<string, number>()
  if (twelveWeeks) {
    for (const employeeId of daysWorked.keys()) {
      const average = Math.round(Math.max(0, twelveWeeks.get(employeeId) ?? 0) / AVERAGE_WEEKS)
      if (average > MAX_AVERAGE_WEEKLY_MINUTES) longAverage.set(employeeId, average)
    }
  }
  const noBreak = new Set<string>()
  for (const list of perEmployee.values()) {
    // `list` est déjà trié par début ; seuls les créneaux de la semaine affichée sont regardés.
    const mine = list.filter((s) => weekIds.has(s.id))
    let block: TimedShift[] = [], blockEnd = -Infinity
    const close = () => {
      const work = block.reduce((n, s) => n + Math.max(0, s.workMinutes), 0)
      if (work >= BREAK_AFTER_MINUTES && !block.some((s) => (s.breakMinutes ?? 0) >= MIN_BREAK_MINUTES)) for (const s of block) noBreak.add(s.id)
    }
    for (const s of mine) {
      if (block.length > 0 && (s.startMs - blockEnd) / 60_000 >= MIN_BREAK_MINUTES) { close(); block = [] }
      blockEnd = block.length === 0 ? s.endMs : Math.max(blockEnd, s.endMs)
      block.push(s)
    }
    if (block.length > 0) close()
  }
  return { longDay, shortRest, longWeek, noWeeklyRest, sevenDays, longAverage, noBreak }
}

/** Plus long temps sans travail, en minutes, entre les bornes de la semaine (les créneaux sont rognés aux bornes). */
export function longestRestMinutes(shifts: readonly TimedShift[], bounds: WeekBounds): number {
  // Lot 59 : avec une portée, on regarde aussi avant et après la semaine ; un repos ne compte que s'il a au moins
  // 24 h dans la semaine (sans portée, tout repos est dans la semaine et cette règle ne change rien).
  const reach = Math.max(0, bounds.restReachMinutes ?? 0) * 60_000
  const from = bounds.fromMs - reach, to = bounds.toMs + reach
  const minInWeek = reach > 0 ? MIN_WEEKLY_REST_IN_WEEK_MINUTES * 60_000 : 0
  const spans = shifts
    .map((s) => [Math.max(s.startMs, from), Math.min(s.endMs, to)] as const)
    .filter(([a, b]) => b > a)
    .sort((x, y) => x[0] - y[0])
  let cursor = from, longest = 0
  const gap = (a: number, b: number) => {
    const inWeek = Math.min(b, bounds.toMs) - Math.max(a, bounds.fromMs)
    if (inWeek > 0 && inWeek >= minInWeek) longest = Math.max(longest, b - a)
  }
  for (const [a, b] of spans) {
    gap(cursor, a)
    cursor = Math.max(cursor, b)
  }
  gap(cursor, to)
  return longest / 60_000
}

/** Lot 37 — semaine d'un salarié : minutes planifiées et durée hebdomadaire de son contrat (`null` : pas de contrat). */
export interface PartTimeWeek { employeeId: string; plannedMinutes: number; contractWeeklyMinutes: number | null }

export interface PartTimeAlerts {
  /** Salariés à temps partiel au-delà du plafond des heures complémentaires, avec ce plafond en minutes. */
  overCap: Map<string, number>
  /** Salariés à temps partiel planifiés 35 h ou plus. */
  fullTime: Set<string>
}

/** Plafond des heures complémentaires d'un contrat, en minutes, selon la règle de la société (dixième ou tiers). */
export function complementaryCapMinutes(contractWeeklyMinutes: number, rules: HoursRules = LEGAL_HOURS_RULES): number {
  return Math.floor(contractWeeklyMinutes / (rules.complementaryCap === "THIRD" ? 3 : 10))
}

export function partTimeAlerts(weeks: readonly PartTimeWeek[], rules: HoursRules = LEGAL_HOURS_RULES): PartTimeAlerts {
  const overCap = new Map<string, number>(), fullTime = new Set<string>()
  for (const w of weeks) {
    const contract = w.contractWeeklyMinutes
    if (contract === null || contract <= 0 || contract >= LEGAL_WEEK_MINUTES || w.plannedMinutes <= 0) continue
    if (w.plannedMinutes >= LEGAL_WEEK_MINUTES) fullTime.add(w.employeeId)
    const { complementaryMinutes } = splitWeekExtra(w.plannedMinutes, contract)
    if (splitComplementaryWeek(complementaryMinutes, contract, rules).overCap) overCap.set(w.employeeId, complementaryCapMinutes(contract, rules))
  }
  return { overCap, fullTime }
}

export interface NightAlerts {
  /** Salariés travailleurs de nuit sur la semaine affichée (ou sur 12 mois, lot 62). */
  nightWorkers: Set<string>
  /** Créneaux d'un jour de plus de 8 h de travail pour un travailleur de nuit. */
  longNightDay: Set<string>
  /** Lot 62 : travailleurs de nuit par leurs 270 h de nuit sur 12 mois seulement (pas par la semaine affichée). */
  byYear?: Set<string>
}

/** Lot 62 — premier jour des 12 mois consécutifs qui finissent le dimanche `sunday` (minuit UTC du jour local). */
export function nightYearStart(sunday: Date): Date {
  const d = new Date(sunday.getTime())
  d.setUTCFullYear(d.getUTCFullYear() - 1)
  return addDays(d, 1)
}

/**
 * `nightByShift` : minutes de chaque créneau dans la plage de nuit de la société (absent : 0). `yearNightMinutes`
 * (lot 62) : minutes de nuit de chaque salarié sur les 12 mois qui finissent avec la semaine.
 */
export function nightAlerts(week: readonly TimedShift[], nightByShift: ReadonlyMap<string, number>, yearNightMinutes?: ReadonlyMap<string, number>): NightAlerts {
  const nightWorkers = new Set<string>(), longNightDay = new Set<string>(), byYear = new Set<string>()
  const perDay = new Map<string, TimedShift[]>()
  for (const s of week) perDay.set(`${s.employeeId}|${s.day}`, [...(perDay.get(`${s.employeeId}|${s.day}`) ?? []), s])
  const nightDays = new Map<string, number>(), nightOfDay = new Map<string, number>()
  for (const [key, list] of perDay) {
    const night = list.reduce((n, s) => n + Math.max(0, nightByShift.get(s.id) ?? 0), 0)
    nightOfDay.set(key, night)
    if (night >= NIGHT_WORKER_MIN_NIGHT_MINUTES) nightDays.set(list[0].employeeId, (nightDays.get(list[0].employeeId) ?? 0) + 1)
  }
  for (const [employeeId, n] of nightDays) if (n >= NIGHT_WORKER_MIN_DAYS) nightWorkers.add(employeeId)
  for (const [employeeId, m] of yearNightMinutes ?? []) {
    if (m >= NIGHT_WORKER_YEAR_MINUTES && !nightWorkers.has(employeeId)) { nightWorkers.add(employeeId); byYear.add(employeeId) }
  }
  for (const [key, list] of perDay) {
    const employeeId = list[0].employeeId
    if (!nightWorkers.has(employeeId)) continue
    if (byYear.has(employeeId) && (nightOfDay.get(key) ?? 0) <= 0) continue
    if (list.reduce((n, s) => n + Math.max(0, s.workMinutes), 0) > MAX_NIGHT_WORKER_DAILY_MINUTES) for (const s of list) longNightDay.add(s.id)
  }
  return { nightWorkers, longNightDay, byYear }
}

/**
 * Lot 40 — créneaux d'un jour où un salarié à temps partiel (`partTimeEmployees`) a plus d'une coupure, ou une coupure
 * de plus de 2 h. Tous les créneaux du jour sont signalés.
 */
export function partTimeSplitAlerts(week: readonly TimedShift[], partTimeEmployees: ReadonlySet<string>): Set<string> {
  const flagged = new Set<string>()
  const perDay = new Map<string, TimedShift[]>()
  for (const s of week) if (partTimeEmployees.has(s.employeeId)) perDay.set(`${s.employeeId}|${s.day}`, [...(perDay.get(`${s.employeeId}|${s.day}`) ?? []), s])
  for (const list of perDay.values()) {
    const sorted = [...list].sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs)
    let end = sorted[0].endMs, cuts = 0, longest = 0
    for (const s of sorted.slice(1)) {
      const gap = (s.startMs - end) / 60_000
      if (gap > 0) { cuts++; longest = Math.max(longest, gap) }
      end = Math.max(end, s.endMs)
    }
    if (cuts > MAX_PART_TIME_INTERRUPTIONS || longest > MAX_PART_TIME_INTERRUPTION_MINUTES) for (const s of list) flagged.add(s.id)
  }
  return flagged
}

/** Lot 41 — contrat à temps partiel de moins de 24 h par semaine (repère, pas une alerte). */
export function underMinimumPartTime(contractWeeklyMinutes: number | null | undefined): boolean {
  return contractWeeklyMinutes != null && contractWeeklyMinutes > 0 && contractWeeklyMinutes < MIN_PART_TIME_WEEKLY_MINUTES
}

/**
 * Lot 41 — créneaux qui commencent un 1er mai (jour local du créneau). Lot 61 : avec le fuseau de la société, aussi ceux
 * dont une partie tombe le 1er mai (nuit du 30 avril qui passe minuit), comme le rapport d'heures depuis le lot 60.
 */
export function mayDayShifts(week: readonly TimedShift[], timeZone?: string): Set<string> {
  const touches = (s: TimedShift) => isMayDay(s.day) || (timeZone !== undefined && [...minutesByLocalDay(new Date(s.startMs), new Date(s.endMs), timeZone).keys()].some(isMayDay))
  return new Set(week.filter(touches).map((s) => s.id))
}

export function legalAlertsLabel(a: LegalAlerts, p?: PartTimeAlerts, n?: NightAlerts, split?: ReadonlySet<string>, mayDay?: ReadonlySet<string>): string | null {
  const parts: string[] = []
  const days = a.longDay.size, rests = a.shortRest.size, weeks = a.longWeek.size
  if (days > 0) parts.push(`${days} créneau${days > 1 ? "x" : ""} sur une journée de plus de 10 h`)
  if (rests > 0) parts.push(`${rests} créneau${rests > 1 ? "x" : ""} avec moins de 11 h de repos depuis la journée précédente`)
  if (weeks > 0) parts.push(`${weeks} salarié${weeks > 1 ? "s" : ""} au-delà de 48 h sur la semaine`)
  const rest = a.noWeeklyRest.size, seven = a.sevenDays.size
  if (rest > 0) parts.push(`${rest} salarié${rest > 1 ? "s" : ""} sans 35 h de repos d'affilée dans la semaine`)
  const avg = a.longAverage.size
  if (avg > 0) parts.push(`${avg} salarié${avg > 1 ? "s" : ""} au-delà de 44 h en moyenne sur 12 semaines`)
  if (seven > 0) parts.push(`${seven} salarié${seven > 1 ? "s" : ""} planifié${seven > 1 ? "s" : ""} les 7 jours`)
  const breaks = a.noBreak.size
  if (breaks > 0) parts.push(`${breaks} créneau${breaks > 1 ? "x" : ""} de 6 h ou plus sans pause de 20 min`)
  const nights = n?.longNightDay.size ?? 0
  if (nights > 0) parts.push(`${nights} créneau${nights > 1 ? "x" : ""} sur une journée de plus de 8 h pour un travailleur de nuit`)
  const cap = p?.overCap.size ?? 0, full = p?.fullTime.size ?? 0
  if (cap > 0) parts.push(`${cap} salarié${cap > 1 ? "s" : ""} à temps partiel au-delà du plafond des heures complémentaires`)
  const cuts = split?.size ?? 0
  if (cuts > 0) parts.push(`${cuts} créneau${cuts > 1 ? "x" : ""} d'un temps partiel avec plus d'une coupure ou une coupure de plus de 2 h dans la journée`)
  const may = mayDay?.size ?? 0
  if (may > 0) parts.push(`${may} créneau${may > 1 ? "x" : ""} le 1er mai, jour chômé sauf activité qui ne peut pas s'interrompre`)
  if (full > 0) parts.push(`${full} salarié${full > 1 ? "s" : ""} à temps partiel planifié${full > 1 ? "s" : ""} 35 h ou plus`)
  return parts.length === 0 ? null : `À vérifier avant publication : ${parts.join(" ; ")}. Limites légales hors dérogation par accord ou convention.`
}

/**
 * Lot 56 : limites légales touchées par le créneau qu'on vient d'enregistrer (ajout ou modification), dites dans le
 * message de réussite. Mêmes règles que les repères de la semaine (lots 34, 35 et 38) ; information seule.
 * Repos de 11 h : le créneau lui-même, ou le créneau suivant du salarié qu'il prive de son repos.
 */
/**
 * Lot 57 : `after` = créneaux du salarié qui commencent la semaine suivante (un créneau du dimanche est comparé au
 * lundi qui suit) ; le repos se mesure depuis la fin de la journée du créneau enregistré.
 */
/** Lot 58 : repères de nuit, de temps partiel et du 1er mai, calculés comme dans la vue de la semaine. */
export interface ShiftExtraAlerts { night?: NightAlerts; partTime?: PartTimeAlerts; split?: ReadonlySet<string>; mayDay?: ReadonlySet<string> }

export function shiftLegalWarning(a: LegalAlerts, week: readonly TimedShift[], shiftId: string, after: readonly TimedShift[] = [], extra: ShiftExtraAlerts = {}): string | null {
  const saved = week.find((s) => s.id === shiftId)
  if (!saved) return null
  const parts: string[] = []
  if (a.longDay.has(saved.id)) parts.push("plus de 10 h ce jour")
  const dayEnd = Math.max(saved.endMs, ...week.filter((s) => s.employeeId === saved.employeeId && s.day === saved.day).map((s) => s.endMs))
  const restCut = a.shortRest.has(saved.id)
    || week.some((s) => s.employeeId === saved.employeeId && s.id !== saved.id && a.shortRest.has(s.id) && s.startMs >= saved.endMs && s.startMs - saved.endMs < MIN_DAILY_REST_MINUTES * 60_000)
    || after.some((s) => s.employeeId === saved.employeeId && s.day !== saved.day && s.startMs >= dayEnd && s.startMs - dayEnd < MIN_DAILY_REST_MINUTES * 60_000)
  if (restCut) parts.push("moins de 11 h de repos")
  if (a.noBreak.has(saved.id)) parts.push("pas de pause de 20 min")
  if (a.longWeek.has(saved.employeeId)) parts.push("plus de 48 h sur la semaine")
  if (a.sevenDays.has(saved.employeeId)) parts.push("7 jours sur 7")
  if (a.noWeeklyRest.has(saved.employeeId)) parts.push("pas de repos de 35 h")
  if (a.longAverage.has(saved.employeeId)) parts.push("plus de 44 h en moyenne sur 12 semaines")
  if (extra.night?.longNightDay.has(saved.id)) parts.push("plus de 8 h ce jour pour un travailleur de nuit")
  if (extra.partTime?.overCap.has(saved.employeeId)) parts.push("plafond des heures complémentaires dépassé")
  if (extra.partTime?.fullTime.has(saved.employeeId)) parts.push("temps partiel planifié 35 h ou plus")
  if (extra.split?.has(saved.id)) parts.push("coupure de temps partiel hors règle")
  if (extra.mayDay?.has(saved.id)) parts.push("1er mai chômé")
  return parts.length > 0 ? `Limites légales : ${parts.join(" ; ")}.` : null
}

/** Limite d'affichage du message de réussite (le bandeau coupe à 300 caractères). */
export const FLASH_MAX_LENGTH = 300

/**
 * Lot 58 : message de réussite tenu sous la limite d'affichage ; s'il la dépasse, il est coupé à la dernière limite
 * entière (« ; ») et finit par « … ».
 */
export function fitFlash(message: string, max = FLASH_MAX_LENGTH): string {
  if (message.length <= max) return message
  const cut = message.lastIndexOf(" ; ", max - 2)
  return `${message.slice(0, cut > 0 ? cut : max - 2)} …`
}
