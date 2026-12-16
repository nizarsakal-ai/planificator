// Heures RH, lot 1 : logique pure (aucune base, aucune session) du contrat, du planning à l'heure et du rapport d'heures.
// Durées en minutes entières ; montants en centimes entiers ; instants en UTC, jours civils dans le fuseau de la société.
// Aucun calcul de paie : le rapport compte des heures, il ne produit ni salaire ni cotisation.
import { LEGAL_HOURS_RULES, nightWindow, type HoursRules } from "@/lib/hr-hours/hours-rules.core"

export const MINUTE_MS = 60_000
export const DAY_MS = 86_400_000
export const MAX_SHIFT_MINUTES = 16 * 60
export const MAX_BREAK_MINUTES = 8 * 60
export const MAX_WEEKLY_MINUTES = 60 * 60
/** Plage de nuit par défaut (21 h – 6 h, heure locale) ; la convention collective peut prévoir autre chose. */
/** Durée légale hebdomadaire (35 h) : en dessous, les heures au-delà du contrat sont « complémentaires » (temps partiel). */
export const LEGAL_WEEK_MINUTES = 35 * 60
export const NIGHT_START_MINUTE = 21 * 60
export const NIGHT_END_MINUTE = 6 * 60

export const CONTRACT_TYPES = ["CDI", "CDD", "APPRENTICESHIP", "INTERIM", "OTHER"] as const
export type ContractType = (typeof CONTRACT_TYPES)[number]
export const CONTRACT_TYPE_LABEL: Record<ContractType, string> = {
  CDI: "CDI", CDD: "CDD", APPRENTICESHIP: "Apprentissage", INTERIM: "Intérim", OTHER: "Autre",
}

export const HR_HOURS_ERRORS = {
  employee: "Salarié introuvable.",
  type: "Type de contrat inconnu.",
  startDate: "Date de début invalide.",
  endDate: "Date de fin invalide : elle doit être le jour du début ou après.",
  cddEnd: "Un CDD ou une mission d'intérim doit avoir une date de fin.",
  weekly: "Durée hebdomadaire invalide (entre 1 h et 60 h, par exemple 35 ou 17,5).",
  hourly: "Taux horaire invalide (entre 0 et 1 000 €).",
  monthly: "Base mensuelle invalide (entre 0 et 1 000 000 €).",
  contractOverlap: "Ce salarié a déjà un contrat sur cette période. Mettez d'abord une date de fin au contrat en cours.",
  contract: "Contrat introuvable.",
  day: "Jour invalide.",
  time: "Heure invalide (format 07:30).",
  sameTime: "L'heure de fin doit être différente de l'heure de début.",
  tooLong: "Un créneau ne peut pas dépasser 16 heures.",
  breakTime: "Pause invalide : elle doit être plus courte que le créneau (8 h au plus).",
  position: "Poste trop long (80 caractères au plus).",
  note: "Remarque trop longue (300 caractères au plus).",
  shiftOverlap: "Ce salarié a déjà un créneau qui chevauche celui-ci.",
  absent: "Ce salarié a une absence validée ce jour-là.",
  shift: "Créneau introuvable.",
  week: "Semaine invalide.",
  nothingToPublish: "Aucun créneau en brouillon sur cette semaine.",
  dayValidated: "La présence de ce jour est déjà validée : annulez d'abord la validation pour modifier le créneau.",
  sameWeek: "Choisissez une autre semaine que celle que vous copiez.",
  nothingToCopy: "Aucun créneau à copier sur cette semaine.",
  nothingCopied: "Aucun créneau copié : la semaine d'arrivée contient déjà ces créneaux, ou les salariés y sont absents.",
} as const

export type Plan<T> = { ok: true; value: T } | { ok: false; error: string }
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error })

// ───────────────────────────── jours et fuseaux ─────────────────────────────

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/
/** « AAAA-MM-JJ » → minuit UTC de ce jour civil ; `null` si le jour n'existe pas. */
export function parseDay(input: string): Date | null {
  const m = DAY.exec(input)
  if (!m) return null
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]) && d.getUTCFullYear() >= 2000 && d.getUTCFullYear() <= 2100 ? d : null
}
export const formatDay = (d: Date) => d.toISOString().slice(0, 10)
export const addDays = (d: Date, n: number) => new Date(d.getTime() + n * DAY_MS)

/** Lundi (minuit UTC) de la semaine du jour civil `d`. */
export function mondayOf(d: Date): Date {
  const weekday = (d.getUTCDay() + 6) % 7
  return addDays(d, -weekday)
}

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/
/** « HH:MM » → minutes depuis minuit ; `null` si invalide. */
export function parseTime(input: string): number | null {
  const m = TIME.exec(input)
  return m ? Number(m[1]) * 60 + Number(m[2]) : null
}

function partsIn(timeZone: string, instant: Date): { day: string; minute: number } {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
  const p = Object.fromEntries(f.formatToParts(instant).map((x) => [x.type, x.value]))
  return { day: `${p.year}-${p.month}-${p.day}`, minute: Number(p.hour) * 60 + Number(p.minute) }
}
/** Fuseau utilisable par Intl ; sinon Europe/Paris. */
export function safeTimeZone(timeZone: string | null | undefined): string {
  try {
    if (timeZone) { new Intl.DateTimeFormat("fr-FR", { timeZone }); return timeZone }
  } catch { /* fuseau inconnu */ }
  return "Europe/Paris"
}
/** Jour civil et minute locale d'un instant dans le fuseau. */
export const localParts = (instant: Date, timeZone: string) => partsIn(timeZone, instant)
/** Instant UTC d'une heure locale d'un jour civil. Heure sautée au changement d'heure : l'instant suivant est retenu. */
export function localToUtc(day: Date, minute: number, timeZone: string): Date {
  const wanted = day.getTime() + minute * MINUTE_MS
  let guess = wanted
  for (let i = 0; i < 3; i++) {
    const p = partsIn(timeZone, new Date(guess))
    const seen = (parseDay(p.day) as Date).getTime() + p.minute * MINUTE_MS
    if (seen === wanted) break
    guess += wanted - seen
  }
  return new Date(guess)
}

// ───────────────────────────── saisies ─────────────────────────────

/** « 35 », « 17,5 », « 35h30 » ou « 35:30 » → minutes ; `null` si invalide. */
export function parseHours(input: string): number | null {
  const s = input.trim().toLowerCase().replace(/\s+/g, "")
  let m = /^(\d{1,3})(?:[h:]([0-5]\d)?)?$/.exec(s)
  if (m) return Number(m[1]) * 60 + Number(m[2] ?? 0)
  m = /^(\d{1,3})[.,](\d{1,2})$/.exec(s)
  if (!m) return null
  const minutes = Number(`${m[1]}.${m[2]}`) * 60
  return Number.isInteger(Math.round(minutes * 100) / 100) ? Math.round(minutes) : null
}
/** « 12 », « 12,5 » ou « 12.50 » → centimes ; `null` si invalide ou négatif. */
export function parseEuros(input: string): number | null {
  const m = /^(\d{1,7})(?:[.,](\d{1,2}))?$/.exec(input.trim().replace(/\s+/g, "").replace(/€$/, ""))
  return m ? Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0")) : null
}

export interface ContractDraft { type: ContractType; startDate: Date; endDate: Date | null; weeklyMinutes: number; hourlyRateCents: number | null; monthlyBaseCents: number | null }
export function planContract(input: { type: string; startDate: string; endDate: string; weeklyHours: string; hourlyRate: string; monthlyBase: string }): Plan<ContractDraft> {
  if (!(CONTRACT_TYPES as readonly string[]).includes(input.type)) return fail(HR_HOURS_ERRORS.type)
  const type = input.type as ContractType
  const startDate = parseDay(input.startDate)
  if (!startDate) return fail(HR_HOURS_ERRORS.startDate)
  const endDate = input.endDate === "" ? null : parseDay(input.endDate)
  if (input.endDate !== "" && (!endDate || endDate.getTime() < startDate.getTime())) return fail(HR_HOURS_ERRORS.endDate)
  if ((type === "CDD" || type === "INTERIM") && !endDate) return fail(HR_HOURS_ERRORS.cddEnd)
  const weeklyMinutes = parseHours(input.weeklyHours)
  if (weeklyMinutes === null || weeklyMinutes < 60 || weeklyMinutes > MAX_WEEKLY_MINUTES) return fail(HR_HOURS_ERRORS.weekly)
  const hourlyRateCents = input.hourlyRate === "" ? null : parseEuros(input.hourlyRate)
  if (input.hourlyRate !== "" && (hourlyRateCents === null || hourlyRateCents > 100_000)) return fail(HR_HOURS_ERRORS.hourly)
  const monthlyBaseCents = input.monthlyBase === "" ? null : parseEuros(input.monthlyBase)
  if (input.monthlyBase !== "" && (monthlyBaseCents === null || monthlyBaseCents > 100_000_000)) return fail(HR_HOURS_ERRORS.monthly)
  return { ok: true, value: { type, startDate, endDate, weeklyMinutes, hourlyRateCents, monthlyBaseCents } }
}

export interface ContractLike { id: string; employeeId: string; type: ContractType; startDate: Date; endDate: Date | null; weeklyMinutes: number; hourlyRateCents: number | null; monthlyBaseCents: number | null }
/** Deux périodes de contrat (jours inclus, fin vide = sans fin) se recouvrent-elles ? */
export function contractsOverlap(a: Pick<ContractLike, "startDate" | "endDate">, b: Pick<ContractLike, "startDate" | "endDate">): boolean {
  const aEnd = a.endDate ? a.endDate.getTime() : Infinity, bEnd = b.endDate ? b.endDate.getTime() : Infinity
  return a.startDate.getTime() <= bEnd && b.startDate.getTime() <= aEnd
}
/** Contrat couvrant le jour civil `day` (le plus récent si plusieurs, ce que le service interdit). */
export function contractAt<C extends Pick<ContractLike, "startDate" | "endDate">>(contracts: readonly C[], day: Date): C | null {
  let found: C | null = null
  for (const c of contracts) {
    if (c.startDate.getTime() > day.getTime()) continue
    if (c.endDate && c.endDate.getTime() < day.getTime()) continue
    if (!found || c.startDate.getTime() > found.startDate.getTime()) found = c
  }
  return found
}

export interface ShiftDraft { startAt: Date; endAt: Date; breakMinutes: number; position: string | null; note: string | null; day: Date }
/** Créneau saisi en heure locale. Une fin avant le début signifie « le lendemain » (travail de nuit). */
export function planShift(input: { day: string; start: string; end: string; breakMinutes: string; position: string; note: string }, timeZone: string): Plan<ShiftDraft> {
  const day = parseDay(input.day)
  if (!day) return fail(HR_HOURS_ERRORS.day)
  const start = parseTime(input.start), end = parseTime(input.end)
  if (start === null || end === null) return fail(HR_HOURS_ERRORS.time)
  if (start === end) return fail(HR_HOURS_ERRORS.sameTime)
  const startAt = localToUtc(day, start, timeZone)
  const endAt = end > start ? localToUtc(day, end, timeZone) : localToUtc(addDays(day, 1), end, timeZone)
  const length = Math.round((endAt.getTime() - startAt.getTime()) / MINUTE_MS)
  if (length <= 0) return fail(HR_HOURS_ERRORS.sameTime)
  if (length > MAX_SHIFT_MINUTES) return fail(HR_HOURS_ERRORS.tooLong)
  const breakMinutes = input.breakMinutes === "" ? 0 : /^\d{1,3}$/.test(input.breakMinutes) ? Number(input.breakMinutes) : -1
  if (breakMinutes < 0 || breakMinutes > MAX_BREAK_MINUTES || breakMinutes >= length) return fail(HR_HOURS_ERRORS.breakTime)
  if (input.position.length > 80) return fail(HR_HOURS_ERRORS.position)
  if (input.note.length > 300) return fail(HR_HOURS_ERRORS.note)
  return { ok: true, value: { startAt, endAt, breakMinutes, position: input.position || null, note: input.note || null, day } }
}

export interface ShiftLike { id: string; employeeId: string; startAt: Date; endAt: Date; breakMinutes: number }
export const shiftsOverlap = (a: Pick<ShiftLike, "startAt" | "endAt">, b: Pick<ShiftLike, "startAt" | "endAt">) =>
  a.startAt.getTime() < b.endAt.getTime() && b.startAt.getTime() < a.endAt.getTime()
/** Minutes de travail d'un créneau, pause déduite. */
export const shiftWorkMinutes = (s: Pick<ShiftLike, "startAt" | "endAt" | "breakMinutes">) =>
  Math.max(0, Math.round((s.endAt.getTime() - s.startAt.getTime()) / MINUTE_MS) - s.breakMinutes)

/**
 * Lot 60 — minutes brutes d'un intervalle par jour civil local « AAAA-MM-JJ », coupé à minuit dans le fuseau (le
 * changement d'heure est suivi : un jour peut compter 23 h ou 25 h).
 */
export function minutesByLocalDay(startAt: Date, endAt: Date, timeZone: string): Map<string, number> {
  const out = new Map<string, number>()
  let cursor = startAt
  while (cursor.getTime() < endAt.getTime()) {
    const day = localParts(cursor, timeZone).day
    const next = localToUtc(addDays(parseDay(day) as Date, 1), 0, timeZone)
    if (next.getTime() <= cursor.getTime()) break
    const until = next.getTime() < endAt.getTime() ? next : endAt
    out.set(day, (out.get(day) ?? 0) + Math.round((until.getTime() - cursor.getTime()) / MINUTE_MS))
    cursor = until
  }
  return out
}

/**
 * Lot 60 — minutes de travail d'un créneau qui tombent les jours retenus par `keep` (jour civil local), à l'heure près :
 * un créneau du samedi 22 h au dimanche 6 h compte 6 h de dimanche. La pause est répartie au prorata des heures.
 */
export function workMinutesOnDays(s: Pick<ShiftLike, "startAt" | "endAt" | "breakMinutes">, timeZone: string, keep: (day: string) => boolean): number {
  const length = Math.round((s.endAt.getTime() - s.startAt.getTime()) / MINUTE_MS)
  if (length <= 0) return 0
  let raw = 0
  for (const [day, minutes] of minutesByLocalDay(s.startAt, s.endAt, timeZone)) if (keep(day)) raw += minutes
  const work = shiftWorkMinutes(s)
  return raw >= length ? work : Math.round((raw * work) / length)
}

/**
 * Minutes d'un créneau dans la plage de nuit locale, pause non déduite.
 * Lot 24 : plage réglable par la convention (`window`, minutes depuis minuit) ; par défaut 21 h – 6 h. Une plage qui
 * commence à minuit (début < fin) ne déborde pas sur la veille.
 * Lot 63 : minutes réelles, changement d'heure compris (la nuit du passage à l'heure d'été dure une heure de moins).
 */
export function nightMinutes(s: Pick<ShiftLike, "startAt" | "endAt">, timeZone: string, window: { startMinute: number; endMinute: number } = nightWindow()): number {
  const startMs = s.startAt.getTime(), endMs = s.endAt.getTime()
  if (endMs <= startMs) return 0
  const first = parseDay(localParts(s.startAt, timeZone).day) as Date
  const crosses = window.startMinute > window.endMinute
  let total = 0
  // Une nuit par jour local, à partir de la veille du jour de début, jusqu'à la première qui commence après la fin.
  for (let d = addDays(first, -1), n = 0; n < 400; d = addDays(d, 1), n++) {
    const from = localToUtc(d, window.startMinute, timeZone).getTime()
    if (from >= endMs) break
    const to = localToUtc(crosses ? addDays(d, 1) : d, window.endMinute, timeZone).getTime()
    total += Math.max(0, Math.min(endMs, to) - Math.max(startMs, from))
  }
  return Math.round(total / MINUTE_MS)
}

/**
 * Lot 63 — heures de nuit de travail effectif : minutes de nuit du créneau, pause répartie au prorata (comme les heures
 * du dimanche et des jours fériés, lot 60). Jamais plus que le travail du créneau.
 */
export function nightWorkMinutes(s: Pick<ShiftLike, "startAt" | "endAt" | "breakMinutes">, timeZone: string, window: { startMinute: number; endMinute: number } = nightWindow()): number {
  const length = Math.round((s.endAt.getTime() - s.startAt.getTime()) / MINUTE_MS)
  if (length <= 0) return 0
  const raw = nightMinutes(s, timeZone, window), work = shiftWorkMinutes(s)
  return raw >= length ? work : Math.round((raw * work) / length)
}

// ───────────────────────────── rapport d'heures ─────────────────────────────

/**
 * Lot 11 — heures d'une semaine au-delà de la durée du contrat. Temps partiel (contrat sous 35 h) : les heures jusqu'à
 * 35 h sont complémentaires, celles au-delà supplémentaires. Contrat à 35 h ou plus : tout est supplémentaire, comme
 * avant ce lot. Règle légale par défaut ; majoration et plafond des complémentaires : `splitComplementaryWeek` (lot 22).
 */
export function splitWeekExtra(totalMinutes: number, weeklyMinutes: number): { complementaryMinutes: number; overtimeMinutes: number } {
  const legal = Math.max(weeklyMinutes, LEGAL_WEEK_MINUTES)
  return { complementaryMinutes: Math.max(0, Math.min(totalMinutes, legal) - weeklyMinutes), overtimeMinutes: Math.max(0, totalMinutes - legal) }
}

/**
 * Lot 22 — heures complémentaires d'une semaine, règle légale par défaut (Code du travail) : plafond d'un dixième de
 * la durée du contrat (L3123-28), porté au tiers au plus par convention ou accord (L3123-20) ; majoration de 10 %
 * jusqu'au dixième (L3123-29), de 25 % au-delà (L3123-21). Les conventions qui prévoient autre chose sont à régler
 * par le cabinet. Au-delà du tiers, l'heure reste comptée à 25 % mais la semaine est signalée.
 * Lot 23 : avec un taux unique de la convention, toutes les heures vont sur la première part (`at10Minutes`, alors
 * « au taux de la convention ») ; `overCap` dit si la semaine dépasse le plafond réglé (dixième ou tiers).
 */
export function splitComplementaryWeek(complementaryMinutes: number, weeklyMinutes: number, rules: HoursRules = LEGAL_HOURS_RULES): { at10Minutes: number; at25Minutes: number; overTenth: boolean; overThird: boolean; overCap: boolean } {
  const c = Math.max(0, complementaryMinutes)
  const tenth = Math.floor(weeklyMinutes / 10), third = Math.floor(weeklyMinutes / 3)
  const at10Minutes = rules.complementaryRatePct === null ? Math.min(c, tenth) : c
  const overTenth = c > tenth, overThird = c > third
  return { at10Minutes, at25Minutes: c - at10Minutes, overTenth, overThird, overCap: rules.complementaryCap === "THIRD" ? overThird : overTenth }
}

export interface ReportEmployee { id: string; firstName: string; lastName: string; jobTitle: string | null }
export interface TimeclockLike { employeeId: string; checkInAt: Date | null; checkOutAt: Date | null }
export interface ReportWeek { monday: string; plannedMinutes: number }
export interface ReportRow {
  employee: ReportEmployee
  contract: ContractLike | null
  /** Minutes prévues par semaine (créneaux dont le jour de début est dans la période). */
  weeks: ReportWeek[]
  plannedMinutes: number
  plannedDays: number
  /** Lot 25 — pauses des créneaux de la période, déjà retirées des heures prévues. */
  breakMinutes: number
  nightMinutes: number
  /** Heures supplémentaires (au-delà du contrat, et de 35 h pour un temps partiel), semaines entières qui se TERMINENT dans la période. */
  overtimeMinutes: number
  /** Lot 11 — heures complémentaires d'un temps partiel : au-delà du contrat, jusqu'à 35 h. Mêmes semaines. */
  complementaryMinutes: number
  /** Lot 22 — part des complémentaires au-delà du dixième du contrat (majorée à 25 %), et semaines en dépassement. */
  complementary25Minutes: number
  complementaryOverTenthWeeks: number
  complementaryOverThirdWeeks: number
  /** Lot 12 — minutes prévues un jour férié (créneaux qui COMMENCENT ce jour-là) ; déjà comptées dans le total prévu. */
  holidayMinutes: number
  /** Lot 42 — minutes prévues un 1er mai (jour chômé, payé double s'il est travaillé, L3133-6), quel que soit le choix
   *  des jours fériés retenus ; déjà comptées dans le total prévu. */
  mayDayMinutes: number
  /** Lot 44 — minutes prévues un dimanche (créneaux qui COMMENCENT ce jour-là), pour une majoration prévue par la
   *  convention ou le contrat ; déjà comptées dans le total prévu. */
  sundayMinutes: number
  /** Lot 46 — heures supplémentaires depuis le 1er janvier de l'année de fin de période (semaines entières terminées
   *  au plus tard à la fin de la période) ; absent si le service ne l'a pas calculé. */
  yearOvertimeMinutes?: number
  /** Lot 48 — contrepartie obligatoire en repos due au-delà du contingent annuel (minutes) ; absent si non calculé. */
  mandatoryRestMinutes?: number
  /** Lot 50 — repos compensateurs validés pris depuis le 1er janvier (minutes) ; absent si non calculé. */
  restTakenMinutes?: number
  normalMinutes: number
  /** Minutes pointées (départ − arrivée, pointages complets de 16 h au plus). */
  workedMinutes: number
  /** Écart pointé − prévu ; `null` sans pointage complet. */
  gapMinutes: number | null
}

/** Lot 46 — contingent annuel légal d'heures supplémentaires (D3121-24), sauf autre chiffre de la convention. */
export const ANNUAL_OVERTIME_QUOTA_MINUTES = 220 * 60

/**
 * Lot 46 — heures supplémentaires de chaque salarié depuis le 1er janvier de l'année de `to` jusqu'à `to` : semaines
 * entières qui se terminent dans cet intervalle, même calcul que le rapport. `shifts` doit couvrir du lundi de la
 * semaine du 1er janvier jusqu'au dimanche de la semaine de `to`.
 */
export function yearToDateOvertime(input: { employeeIds: readonly string[]; contracts: readonly ContractLike[]; shifts: readonly ShiftLike[]; to: Date; timeZone: string }): Map<string, number> {
  const from = parseDay(`${input.to.getUTCFullYear()}-01-01`) as Date
  const rows = buildHoursReport({
    employees: input.employeeIds.map((id) => ({ id, firstName: "", lastName: "", jobTitle: null })),
    contracts: input.contracts, shifts: input.shifts, timeclocks: [], from, to: input.to, timeZone: input.timeZone,
  })
  return new Map(rows.map((r) => [r.employee.id, r.overtimeMinutes]))
}

/** Lot 48 — au-delà de ce nombre de salariés, la contrepartie obligatoire en repos est de 100 % (50 % jusqu'à 20). */
export const MANDATORY_REST_FULL_ABOVE_HEADCOUNT = 20

/**
 * Lot 48 — contrepartie obligatoire en repos (L3121-30, règle par défaut) : pour chaque heure supplémentaire au-delà du
 * contingent annuel, 50 % de repos jusqu'à 20 salariés, 100 % au-delà. Arrondi à la minute inférieure.
 */
export function mandatoryRestMinutes(yearOvertimeMinutes: number, headcount: number, quotaMinutes: number = ANNUAL_OVERTIME_QUOTA_MINUTES): number {
  const over = Math.max(0, yearOvertimeMinutes - quotaMinutes)
  return headcount > MANDATORY_REST_FULL_ABOVE_HEADCOUNT ? over : Math.floor(over / 2)
}

/** Premier et dernier jour civils d'un mois « AAAA-MM » ; `null` si invalide. */
export function monthPeriod(month: string): { from: Date; to: Date } | null {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month)
  if (!m) return null
  const from = parseDay(`${m[1]}-${m[2]}-01`)
  if (!from) return null
  return { from, to: addDays(new Date(Date.UTC(Number(m[1]), Number(m[2]), 1)), -1) }
}
/** Lundis des semaines qui touchent la période [from, to]. */
export function weeksOf(from: Date, to: Date): Date[] {
  const out: Date[] = []
  for (let d = mondayOf(from); d.getTime() <= to.getTime(); d = addDays(d, 7)) out.push(d)
  return out
}

/**
 * Rapport d'heures de la période [from, to] (jours civils inclus). `shifts` doit couvrir les semaines entières qui touchent
 * la période (du lundi de la première au dimanche de la dernière), pour que les heures supplémentaires soient exactes.
 */
/** Lot 60 — jour civil « AAAA-MM-JJ » : dimanche ; 1er mai. */
export const isSunday = (day: string) => parseDay(day)?.getUTCDay() === 0
export const isMayDay = (day: string) => day.slice(5) === "05-01"

export function buildHoursReport(input: {
  employees: readonly ReportEmployee[]; contracts: readonly ContractLike[]; shifts: readonly ShiftLike[]; timeclocks: readonly TimeclockLike[]
  from: Date; to: Date; timeZone: string
  /** Lot 12 — dit si un jour civil « AAAA-MM-JJ » est férié ; sans lui, aucune heure n'est comptée comme fériée. */
  isHoliday?: (day: string) => boolean
  /** Lot 23 — règles de la convention collective ; sans elles, règle légale. */
  rules?: HoursRules
}): ReportRow[] {
  const { from, to, timeZone } = input
  const mondays = weeksOf(from, to)
  const window = nightWindow(input.rules)
  const inPeriod = (day: Date) => day.getTime() >= from.getTime() && day.getTime() <= to.getTime()
  return input.employees.map((employee) => {
    const contracts = input.contracts.filter((c) => c.employeeId === employee.id)
    const contract = contractAt(contracts, to) ?? contractAt(contracts, from) ?? contracts.filter((c) => c.startDate.getTime() <= to.getTime()).sort((a, b) => b.startDate.getTime() - a.startDate.getTime())[0] ?? null
    const wholeWeek = new Map<string, number>(), periodWeek = new Map<string, number>()
    const days = new Set<string>()
    let plannedMinutes = 0, night = 0, holidayMinutes = 0, mayDayMinutes = 0, sundayMinutes = 0, breakMinutes = 0
    for (const s of input.shifts) {
      if (s.employeeId !== employee.id) continue
      const day = parseDay(localParts(s.startAt, timeZone).day) as Date
      const monday = formatDay(mondayOf(day)), minutes = shiftWorkMinutes(s)
      wholeWeek.set(monday, (wholeWeek.get(monday) ?? 0) + minutes)
      if (!inPeriod(day)) continue
      periodWeek.set(monday, (periodWeek.get(monday) ?? 0) + minutes)
      days.add(formatDay(day))
      plannedMinutes += minutes
      breakMinutes += s.breakMinutes
      // Lot 63 : pause déduite au prorata, changement d'heure compris.
      night += nightWorkMinutes(s, timeZone, window)
      // Lot 60 : férié, 1er mai et dimanche comptés à l'heure près sur le jour où elles tombent (créneau qui passe minuit).
      if (input.isHoliday) holidayMinutes += workMinutesOnDays(s, timeZone, input.isHoliday)
      mayDayMinutes += workMinutesOnDays(s, timeZone, isMayDay)
      sundayMinutes += workMinutesOnDays(s, timeZone, isSunday)
    }
    let overtimeMinutes = 0, complementaryMinutes = 0, complementary25Minutes = 0, complementaryOverTenthWeeks = 0, complementaryOverThirdWeeks = 0
    for (const monday of mondays) {
      const sunday = addDays(monday, 6)
      if (!inPeriod(sunday)) continue
      const weekly = contractAt(contracts, sunday)?.weeklyMinutes ?? contractAt(contracts, monday)?.weeklyMinutes
      if (weekly === undefined) continue
      const extra = splitWeekExtra(wholeWeek.get(formatDay(monday)) ?? 0, weekly)
      overtimeMinutes += extra.overtimeMinutes
      complementaryMinutes += extra.complementaryMinutes
      if (extra.complementaryMinutes > 0) {
        const tiers = splitComplementaryWeek(extra.complementaryMinutes, weekly, input.rules)
        complementary25Minutes += tiers.at25Minutes
        if (tiers.overTenth) complementaryOverTenthWeeks++
        if (tiers.overThird) complementaryOverThirdWeeks++
      }
    }
    let workedMinutes = 0, complete = 0
    for (const t of input.timeclocks) {
      if (t.employeeId !== employee.id || !t.checkInAt || !t.checkOutAt) continue
      const minutes = Math.round((t.checkOutAt.getTime() - t.checkInAt.getTime()) / MINUTE_MS)
      if (minutes <= 0 || minutes > MAX_SHIFT_MINUTES) continue
      workedMinutes += minutes
      complete++
    }
    return {
      employee, contract,
      weeks: mondays.map((m) => ({ monday: formatDay(m), plannedMinutes: periodWeek.get(formatDay(m)) ?? 0 })),
      plannedMinutes, plannedDays: days.size, breakMinutes, nightMinutes: night, overtimeMinutes, complementaryMinutes, holidayMinutes, mayDayMinutes, sundayMinutes,
      complementary25Minutes, complementaryOverTenthWeeks, complementaryOverThirdWeeks,
      normalMinutes: Math.max(0, plannedMinutes - overtimeMinutes - complementaryMinutes), workedMinutes,
      gapMinutes: complete > 0 ? workedMinutes - plannedMinutes : null,
    }
  })
}

/**
 * Lot 25 — base mensuelle en minutes d'un contrat : durée hebdomadaire × 52 semaines ÷ 12 mois, arrondie à la minute
 * (35 h → 151 h 40, soit 151,67 h).
 */
export const monthlyBaseMinutes = (weeklyMinutes: number) => Math.round((weeklyMinutes * 52) / 12)

// ───────────────────────────── affichage ─────────────────────────────

/** 125 → « 2h05 » ; 0 → « – ». */
export function fmtMinutes(minutes: number, zero = "–"): string {
  if (minutes === 0) return zero
  const sign = minutes < 0 ? "−" : "", abs = Math.abs(minutes)
  return `${sign}${Math.floor(abs / 60)}h${String(abs % 60).padStart(2, "0")}`
}
/** 450 → « 07:30 ». */
export const fmtClock = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`
/** 1250 → « 12,50 ». */
export const fmtCents = (cents: number) => `${Math.floor(cents / 100)},${String(cents % 100).padStart(2, "0")}`
/** Durée hebdomadaire : 2100 → « 35 h », 1050 → « 17 h 30 ». */
export const fmtWeekly = (minutes: number) => (minutes % 60 === 0 ? `${minutes / 60} h` : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}`)
const DAY_LABEL = new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" })
const LONG_DAY = new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" })
const MONTH_LABEL = new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", month: "long", year: "numeric" })
export const dayLabel = (d: Date) => DAY_LABEL.format(d)
export const longDay = (d: Date) => LONG_DAY.format(d).replace(/^1 /, "1er ")
export const monthLabel = (d: Date) => MONTH_LABEL.format(d)
export const formatMonth = (d: Date) => d.toISOString().slice(0, 7)
