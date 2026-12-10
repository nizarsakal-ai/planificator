// Heures RH, lot 2 : logique pure (aucune base, aucune session) des congés : règle par type, jours fériés, décompte des
// jours d'une absence, acquisition et solde. Jours en centièmes entiers (2,5 j = 250). Les soldes ne sont jamais stockés.
// Règles par défaut = droit commun français ; une convention collective peut prévoir autre chose : à contrôler.
import { DAY_MS, addDays, formatDay, parseDay, type Plan } from "@/lib/hr-hours/hr-hours.core"
import { holidayRetained, type HoursRules } from "@/lib/hr-hours/hours-rules.core"

export const LEAVE_KINDS = ["VACATION", "RTT", "COMP_REST"] as const
export type LeaveKind = (typeof LEAVE_KINDS)[number]
export const LEAVE_KIND_LABEL: Record<LeaveKind, string> = { VACATION: "Congés payés", RTT: "RTT", COMP_REST: "Repos compensateur" }
export const isLeaveKind = (v: string): v is LeaveKind => (LEAVE_KINDS as readonly string[]).includes(v)

export const COUNTING_METHODS = ["WORKING_DAYS_6", "WORKING_DAYS_5"] as const
export type CountingMethod = (typeof COUNTING_METHODS)[number]
export const COUNTING_METHOD_LABEL: Record<CountingMethod, string> = {
  WORKING_DAYS_6: "Jours ouvrables (lundi au samedi)",
  WORKING_DAYS_5: "Jours ouvrés (lundi au vendredi)",
}

export const MAX_DAYS_X100 = 36_600
export const MAX_ACCRUAL_X100 = 1_000
export const MAX_REASON = 300

export const LEAVE_ERRORS = {
  kind: "Type de congé inconnu.",
  method: "Mode de décompte inconnu.",
  accrual: "Acquisition mensuelle invalide (entre 0 et 10 jours, par exemple 2,5).",
  allowance: "Dotation annuelle invalide (entre 0 et 366 jours).",
  cap: "Plafond invalide (entre 0 et 366 jours, ou vide).",
  carry: "Report invalide (entre 0 et 366 jours, ou vide pour ne rien reporter).",
  month: "Mois de début de période invalide.",
  employee: "Salarié introuvable.",
  days: "Nombre de jours invalide (par exemple 2, -1,5 ou 0,5 ; jamais zéro).",
  date: "Date d'effet invalide.",
  reason: "Le motif est obligatoire (300 caractères au plus).",
} as const

const fail = (error: string): { ok: false; error: string } => ({ ok: false, error })

export interface LeavePolicyValues {
  kind: LeaveKind
  enabled: boolean
  countingMethod: CountingMethod
  accrualPerMonthX100: number
  annualAllowanceX100: number
  annualCapX100: number | null
  periodStartMonth: number
  allowAnticipated: boolean
  /** Lot 8 : jours non pris reportés sur la période suivante, au plus. `null` : aucun report. */
  carryOverCapX100: number | null
}

/** Règle appliquée tant que la société n'a rien enregistré : congés payés légaux actifs, RTT et repos éteints. */
export function defaultPolicy(kind: LeaveKind): LeavePolicyValues {
  if (kind === "VACATION") return { kind, enabled: true, countingMethod: "WORKING_DAYS_6", accrualPerMonthX100: 250, annualAllowanceX100: 0, annualCapX100: 3000, periodStartMonth: 6, allowAnticipated: false, carryOverCapX100: null }
  return { kind, enabled: false, countingMethod: "WORKING_DAYS_5", accrualPerMonthX100: 0, annualAllowanceX100: 0, annualCapX100: null, periodStartMonth: 1, allowAnticipated: false, carryOverCapX100: null }
}

// ───────────────────────────── saisies ─────────────────────────────

/** « 2 », « 2,5 », « -1.25 » → centièmes de jour ; `null` si invalide. */
export function parseDaysX100(input: string, signed = false): number | null {
  const m = /^([+-])?(\d{1,3})(?:[.,](\d{1,2}))?$/.exec(input.trim().replace(/\s+/g, "").replace(/j$/i, ""))
  if (!m || (m[1] && !signed)) return null
  const v = Number(m[2]) * 100 + Number((m[3] ?? "").padEnd(2, "0"))
  return m[1] === "-" ? -v : v
}

export function planPolicy(input: { kind: string; enabled: boolean; countingMethod: string; accrualPerMonth: string; annualAllowance: string; annualCap: string; periodStartMonth: string; allowAnticipated: boolean; carryOverCap?: string }): Plan<LeavePolicyValues> {
  if (!isLeaveKind(input.kind)) return fail(LEAVE_ERRORS.kind)
  if (!(COUNTING_METHODS as readonly string[]).includes(input.countingMethod)) return fail(LEAVE_ERRORS.method)
  const accrual = input.accrualPerMonth === "" ? 0 : parseDaysX100(input.accrualPerMonth)
  if (accrual === null || accrual > MAX_ACCRUAL_X100) return fail(LEAVE_ERRORS.accrual)
  const allowance = input.annualAllowance === "" ? 0 : parseDaysX100(input.annualAllowance)
  if (allowance === null || allowance > MAX_DAYS_X100) return fail(LEAVE_ERRORS.allowance)
  const cap = input.annualCap === "" ? null : parseDaysX100(input.annualCap)
  if (input.annualCap !== "" && (cap === null || cap > MAX_DAYS_X100)) return fail(LEAVE_ERRORS.cap)
  const month = /^\d{1,2}$/.test(input.periodStartMonth) ? Number(input.periodStartMonth) : 0
  if (month < 1 || month > 12) return fail(LEAVE_ERRORS.month)
  const carryInput = input.carryOverCap ?? ""
  const carry = carryInput === "" ? null : parseDaysX100(carryInput)
  if (carryInput !== "" && (carry === null || carry > MAX_DAYS_X100)) return fail(LEAVE_ERRORS.carry)
  return { ok: true, value: { kind: input.kind, enabled: input.enabled, countingMethod: input.countingMethod as CountingMethod, accrualPerMonthX100: accrual, annualAllowanceX100: allowance, annualCapX100: cap, periodStartMonth: month, allowAnticipated: input.allowAnticipated, carryOverCapX100: carry } }
}

export interface AdjustmentDraft { kind: LeaveKind; daysX100: number; effectiveDate: Date; reason: string }
export function planAdjustment(input: { kind: string; days: string; effectiveDate: string; reason: string }): Plan<AdjustmentDraft> {
  if (!isLeaveKind(input.kind)) return fail(LEAVE_ERRORS.kind)
  const daysX100 = parseDaysX100(input.days, true)
  if (daysX100 === null || daysX100 === 0 || Math.abs(daysX100) > MAX_DAYS_X100) return fail(LEAVE_ERRORS.days)
  const effectiveDate = parseDay(input.effectiveDate)
  if (!effectiveDate) return fail(LEAVE_ERRORS.date)
  const reason = input.reason.trim()
  if (reason.length < 1 || reason.length > MAX_REASON) return fail(LEAVE_ERRORS.reason)
  return { ok: true, value: { kind: input.kind, daysX100, effectiveDate, reason } }
}

// ───────────────────────────── jours fériés et décompte ─────────────────────────────

const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d))
/** Dimanche de Pâques (calendrier grégorien, algorithme de Meeus). */
export function easterSunday(year: number): Date {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451)
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1
  return utc(year, month - 1, day)
}
/** Lot 12 — noms des 11 jours fériés, dans l'ordre de `holidayDays`. */
export const PUBLIC_HOLIDAY_NAMES = ["Jour de l'An", "Lundi de Pâques", "Fête du Travail", "Victoire 1945", "Ascension", "Lundi de Pentecôte", "Fête nationale", "Assomption", "Toussaint", "Armistice 1918", "Noël"] as const
function holidayDays(year: number): Date[] {
  const easter = easterSunday(year)
  return [
    utc(year, 0, 1), addDays(easter, 1), utc(year, 4, 1), utc(year, 4, 8), addDays(easter, 39), addDays(easter, 50),
    utc(year, 6, 14), utc(year, 7, 15), utc(year, 10, 1), utc(year, 10, 11), utc(year, 11, 25),
  ]
}
const holidayCache = new Map<number, ReadonlySet<string>>()
/** Les 11 jours fériés légaux de France métropolitaine pour une année (jours « AAAA-MM-JJ »). */
export function publicHolidays(year: number): ReadonlySet<string> {
  const cached = holidayCache.get(year)
  if (cached) return cached
  const set: ReadonlySet<string> = new Set(holidayDays(year).map(formatDay))
  holidayCache.set(year, set)
  return set
}
export const isPublicHoliday = (day: Date) => publicHolidays(day.getUTCFullYear()).has(formatDay(day))
/** Lot 24 — rang (0 à 10, ordre de `PUBLIC_HOLIDAY_NAMES`) du jour férié qui tombe ce jour civil, ou −1. */
export function publicHolidayIndex(day: Date): number {
  const key = formatDay(day)
  return holidayDays(day.getUTCFullYear()).findIndex((d) => formatDay(d) === key)
}
/** Lot 24 — jour férié retenu par la convention pour les heures « jour férié » (sans règle : les 11 jours légaux). */
export const isRetainedHoliday = (day: Date, rules?: Pick<HoursRules, "holidayMask">) => (rules ? holidayRetained(rules, publicHolidayIndex(day)) : isPublicHoliday(day))
/** Lot 12 — nom du jour férié qui tombe ce jour civil, ou `null`. */
export function publicHolidayName(day: Date): string | null {
  const key = formatDay(day), i = holidayDays(day.getUTCFullYear()).findIndex((d) => formatDay(d) === key)
  return i < 0 ? null : PUBLIC_HOLIDAY_NAMES[i]
}

export interface DayRange { start: Date; end: Date }
/** Jour décompté d'un congé : ni dimanche, ni samedi en jours ouvrés, ni jour férié. */
export function isCountedDay(day: Date, method: CountingMethod): boolean {
  const weekday = day.getUTCDay()
  if (weekday === 0 || (method === "WORKING_DAYS_5" && weekday === 6)) return false
  return !isPublicHoliday(day)
}
/** Jours décomptés d'une absence (bornes incluses), limités à la fenêtre si elle est donnée. */
export function countLeaveDays(absence: DayRange, method: CountingMethod, window?: DayRange): number {
  const from = Math.max(absence.start.getTime(), window ? window.start.getTime() : -Infinity)
  const to = Math.min(absence.end.getTime(), window ? window.end.getTime() : Infinity)
  let n = 0
  for (let t = from; t <= to && n < 800; t += DAY_MS) if (isCountedDay(new Date(t), method)) n++
  return n
}

/** Lot 8 : demi-journées d'une absence. Le premier jour ne compte que l'après-midi, le dernier que le matin. */
export interface HalfDays { startsAfternoon?: boolean; endsAtNoon?: boolean }
export const HALF_DAY_ERROR = "Sur une seule journée, choisissez le matin ou l'après-midi, pas les deux."
/** Une absence d'un seul jour ne peut pas être coupée aux deux bouts. */
export const halfDaysAreValid = (a: DayRange & HalfDays) => !(a.startsAfternoon && a.endsAtNoon && a.start.getTime() === a.end.getTime())
/**
 * Jours décomptés d'une absence, en centièmes, demi-journées comprises : une demi-journée retire 0,5 j si le jour
 * concerné est décompté (ni dimanche, ni férié…) et tombe dans la fenêtre.
 */
export function countLeaveX100(absence: DayRange & HalfDays, method: CountingMethod, window?: DayRange): number {
  let x100 = countLeaveDays(absence, method, window) * 100
  const counted = (d: Date) => isCountedDay(d, method) && (!window || (d.getTime() >= window.start.getTime() && d.getTime() <= window.end.getTime()))
  if (absence.startsAfternoon && counted(absence.start)) x100 -= 50
  if (absence.endsAtNoon && counted(absence.end)) x100 -= 50
  return Math.max(0, x100)
}
/** L'absence couvre-t-elle toute la journée `day` ? Faux pour le jour d'une demi-journée (le salarié travaille l'autre moitié). */
export function coversWholeDay(a: { startDate: Date; endDate: Date; startsAfternoon?: boolean; endsAtNoon?: boolean }, day: Date): boolean {
  const t = day.getTime()
  if (t < a.startDate.getTime() || t > a.endDate.getTime()) return false
  return !((a.startsAfternoon && t === a.startDate.getTime()) || (a.endsAtNoon && t === a.endDate.getTime()))
}
/** « matin », « après-midi » ou rien, pour l'affichage d'une absence. */
export function halfDayNote(a: { startDate: Date; endDate: Date; startsAfternoon?: boolean; endsAtNoon?: boolean }): string {
  const one = a.startDate.getTime() === a.endDate.getTime()
  if (one) return a.startsAfternoon ? "après-midi seulement" : a.endsAtNoon ? "matin seulement" : ""
  return [a.startsAfternoon ? "à partir de l'après-midi du premier jour" : "", a.endsAtNoon ? "jusqu'au midi du dernier jour" : ""].filter(Boolean).join(", ")
}

// ───────────────────────────── période, acquisition, solde ─────────────────────────────

/** Période de référence (12 mois, bornes incluses) qui contient `day`, pour un début de période au 1er du mois donné. */
export function periodOf(day: Date, startMonth: number): DayRange {
  const y = day.getUTCFullYear(), m = day.getUTCMonth() + 1
  const startYear = m >= startMonth ? y : y - 1
  return { start: utc(startYear, startMonth - 1, 1), end: addDays(utc(startYear + 1, startMonth - 1, 1), -1) }
}

export interface ContractSpan { startDate: Date; endDate: Date | null }
/** Jours de `range` couverts par au moins un contrat (les contrats d'un salarié ne se chevauchent pas). */
export function coveredDays(contracts: readonly ContractSpan[], range: DayRange): number {
  let n = 0
  for (const c of contracts) {
    const from = Math.max(c.startDate.getTime(), range.start.getTime())
    const to = Math.min(c.endDate ? c.endDate.getTime() : Infinity, range.end.getTime())
    if (to >= from) n += Math.round((to - from) / DAY_MS) + 1
  }
  return n
}
const daysIn = (range: DayRange) => Math.round((range.end.getTime() - range.start.getTime()) / DAY_MS) + 1

/**
 * Jours acquis au fil des mois sur `period`, jusqu'à `upTo` inclus : pour chaque mois civil, le taux mensuel au prorata
 * des jours couverts par un contrat. Arrondi au centième inférieur, plafonné par la règle.
 */
export function accruedX100(policy: Pick<LeavePolicyValues, "accrualPerMonthX100" | "annualCapX100">, contracts: readonly ContractSpan[], period: DayRange, upTo: Date): number {
  if (policy.accrualPerMonthX100 <= 0) return 0
  const limit = Math.min(period.end.getTime(), upTo.getTime())
  let total = 0
  for (let i = 0; i < 12; i++) {
    const first = utc(period.start.getUTCFullYear(), period.start.getUTCMonth() + i, 1)
    if (first.getTime() > limit) break
    const last = addDays(utc(first.getUTCFullYear(), first.getUTCMonth() + 1, 1), -1)
    const covered = coveredDays(contracts, { start: first, end: new Date(Math.min(last.getTime(), limit)) })
    total += (policy.accrualPerMonthX100 * covered) / daysIn({ start: first, end: last })
  }
  const floored = Math.floor(total + 1e-6)
  return policy.annualCapX100 === null ? floored : Math.min(floored, policy.annualCapX100)
}
/** Dotation fixe de la période, au prorata des jours de la période couverts par un contrat. */
export function allowanceX100(policy: Pick<LeavePolicyValues, "annualAllowanceX100">, contracts: readonly ContractSpan[], period: DayRange): number {
  if (policy.annualAllowanceX100 <= 0) return 0
  return Math.floor((policy.annualAllowanceX100 * coveredDays(contracts, period)) / daysIn(period) + 1e-6)
}

export interface AbsenceSpan extends HalfDays { startDate: Date; endDate: Date; status: "PENDING" | "APPROVED" | "REJECTED" }
export interface AdjustmentLike { daysX100: number; effectiveDate: Date }
export interface LeaveBalance {
  kind: LeaveKind
  period: DayRange
  /** Acquis sur la période précédente : utilisable pendant la période en cours. */
  carriedX100: number
  /** Lot 8 : jours non pris de la période précédente, reportés dans la limite fixée par la règle (0 sans report). */
  carryOverX100: number
  /** En cours d'acquisition sur la période en cours (utilisable tout de suite seulement si la règle le permet). */
  accruingX100: number
  /** Dotation fixe de la période en cours. */
  grantedX100: number
  adjustmentsX100: number
  takenX100: number
  pendingX100: number
  availableX100: number
  /** Disponible une fois les demandes en attente acceptées. */
  afterPendingX100: number
}

/**
 * Solde d'un salarié pour un type de congé, à la date `today`.
 * Disponible = acquis de la période précédente + dotation + ajustements de la période − jours pris sur la période
 * (+ jours en cours d'acquisition si la prise anticipée est permise).
 * Report (lot 8) : si la règle fixe un plafond de report, le reliquat de la période précédente (ce qui y était
 * utilisable − ce qui y a été pris) s'ajoute, entre 0 et ce plafond. Un seul niveau : le reliquat ne tient pas compte d'un
 * report plus ancien. Sans plafond, rien n'est reporté (un report se saisit alors par un ajustement).
 */
export function computeBalance(input: { policy: LeavePolicyValues; contracts: readonly ContractSpan[]; absences: readonly AbsenceSpan[]; adjustments: readonly AdjustmentLike[]; today: Date }): LeaveBalance {
  const { policy, contracts, today } = input
  const period = periodOf(today, policy.periodStartMonth)
  const previous = periodOf(addDays(period.start, -1), policy.periodStartMonth)
  const carriedX100 = accruedX100(policy, contracts, previous, previous.end)
  const accruingX100 = accruedX100(policy, contracts, period, today)
  const grantedX100 = allowanceX100(policy, contracts, period)
  const within = (range: DayRange) => (d: Date) => d.getTime() >= range.start.getTime() && d.getTime() <= range.end.getTime()
  const adjustmentsIn = (range: DayRange) => input.adjustments.reduce((n, a) => n + (within(range)(a.effectiveDate) ? a.daysX100 : 0), 0)
  const days = (status: AbsenceSpan["status"], range: DayRange) => input.absences.reduce((n, a) => n + (a.status === status ? countLeaveX100({ start: a.startDate, end: a.endDate, startsAfternoon: a.startsAfternoon, endsAtNoon: a.endsAtNoon }, policy.countingMethod, range) : 0), 0)
  const adjustmentsX100 = adjustmentsIn(period)
  const takenX100 = days("APPROVED", period), pendingX100 = days("PENDING", period)
  let carryOverX100 = 0
  if (policy.carryOverCapX100 !== null && policy.carryOverCapX100 > 0) {
    const older = periodOf(addDays(previous.start, -1), policy.periodStartMonth)
    const leftover = accruedX100(policy, contracts, older, older.end) + allowanceX100(policy, contracts, previous) + adjustmentsIn(previous) - days("APPROVED", previous)
    carryOverX100 = Math.min(Math.max(0, leftover), policy.carryOverCapX100)
  }
  const availableX100 = carriedX100 + carryOverX100 + grantedX100 + adjustmentsX100 - takenX100 + (policy.allowAnticipated ? accruingX100 : 0)
  return { kind: policy.kind, period, carriedX100, carryOverX100, accruingX100, grantedX100, adjustmentsX100, takenX100, pendingX100, availableX100, afterPendingX100: availableX100 - pendingX100 }
}

// ───────────────────────────── affichage ─────────────────────────────

/** 250 → « 2,5 j » ; 0 → « 0 j » ; −100 → « −1 j ». */
export function fmtDays(x100: number): string {
  const abs = Math.abs(x100), whole = Math.floor(abs / 100), frac = abs % 100
  const text = frac === 0 ? String(whole) : `${whole},${String(frac).padStart(2, "0").replace(/0$/, "")}`
  return `${x100 < 0 ? "−" : ""}${text} j`
}
/** Valeur de champ : 250 → « 2,5 ». */
export const daysFieldValue = (x100: number) => fmtDays(x100).replace(/ j$/, "").replace("−", "-")
export const MONTH_NAMES = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"] as const
