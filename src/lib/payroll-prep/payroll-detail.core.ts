/**
 * Heures RH, lot 4 : paie préparée — règles PURES (aucune base, aucune horloge).
 *
 * - Détail des heures pointées du mois : normales, supplémentaires à 25 % et à 50 %, heures de nuit.
 *   Règle par défaut, À CONTRÔLER avec le cabinet comptable : les heures supplémentaires sont comptées par semaine
 *   civile (lundi à dimanche) ENTIÈRE qui se termine dans le mois, au-delà de la durée hebdomadaire du contrat ; les
 *   8 premières à 25 %, les suivantes à 50 %. Sans contrat, aucune heure supplémentaire n'est calculée. Lot 11 — temps
 *   partiel (contrat sous 35 h) : les heures entre le contrat et 35 h sont complémentaires, celles au-delà de 35 h
 *   supplémentaires ; leur plafond et leur majoration ne sont pas contrôlés. Conventions collectives, modulation et
 *   repos compensateur ne sont PAS traités.
 * - Acomptes : saisie validée (mois, montant, note).
 * - Export pour le logiciel de paie : une ligne par salarié et par élément non nul, « matricule ; code ; valeur ; début ;
 *   fin ». Les codes sont ceux du dossier de paie (fournis par le cabinet) ; rien n'est inventé : un élément sans code
 *   ou un salarié sans matricule n'est pas exporté, et il est signalé.
 * AUCUN calcul de salaire, de majoration en euros ni de cotisation.
 */
import { addDays, contractAt, formatDay, isMayDay, isSunday, mondayOf, nightMinutes, parseDay, splitComplementaryWeek, splitWeekExtra, workMinutesOnDays } from "@/lib/hr-hours/hr-hours.core"
import { isRetainedHoliday } from "@/lib/hr-hours/leave.core"
import { LEGAL_HOURS_RULES, hourLabel, isLegalRules, nightWindow, type HoursRules } from "@/lib/hr-hours/hours-rules.core"
import {
  ABSENCE_KINDS, MAX_WORK_MINUTES_PER_DAY, csvCell, daysPlain, eurosPlain, hoursDecimal, monthBounds, parseAmount,
  type AbsenceKind, type HoursDetail, type PrepayLine,
} from "@/lib/payroll-prep/prepay.core"

export type Plan<T> = { ok: true; value: T } | { ok: false; error: string }
const ko = (error: string): { ok: false; error: string } => ({ ok: false, error })

export const PAYROLL_DETAIL_ERRORS = {
  notFound: "Élément introuvable.",
  employee: "Salarié introuvable ou inactif.",
  month: "Mois de paie invalide.",
  note: "Note trop longue (200 caractères au plus).",
  closed: "La pré-paie de ce mois est clôturée : cet acompte n'est plus modifiable.",
  decided: "Cet acompte a déjà reçu une décision.",
  exportCode: "Code invalide : 20 caractères au plus, lettres, chiffres, point, tiret ou tiret bas.",
  payrollNumber: "Matricule invalide : 20 caractères au plus, lettres, chiffres, point, tiret ou tiret bas.",
  duplicateNumber: "Deux salariés ne peuvent pas avoir le même matricule.",
  // Lot 9 : demande d'acompte faite par le salarié depuis son espace.
  selfMonth: "Mois de paie invalide : une demande ne peut viser que le mois en cours ou le mois suivant.",
  tooMany: "Vous avez déjà 3 demandes d'acompte en attente : attendez une décision ou retirez-en une.",
  notYours: "Seule une demande en attente que vous avez faite vous-même peut être retirée.",
} as const

// ───────────────────────────── détail des heures ─────────────────────────────

export const OVERTIME_FIRST_TIER_MINUTES = 8 * 60
export const NO_HOURS: HoursDetail = { normalMinutes: 0, overtime25Minutes: 0, overtime50Minutes: 0, nightMinutes: 0, complementaryMinutes: 0, holidayMinutes: 0 }
/** Un aller-retour fermé ; `day` = jour de travail « AAAA-MM-JJ » (celui de l'arrivée). */
export interface WorkedSegment { employeeId: string; day: string; startAt: Date; endAt: Date }
export interface WeeklyContract { employeeId: string; startDate: Date; endDate: Date | null; weeklyMinutes: number }

/**
 * Détail des heures du mois par salarié. `segments` doit couvrir du lundi de la première semaine jusqu'à la fin du mois,
 * pour que les semaines à cheval sur le mois précédent soient entières. Les allers-retours incohérents (durée nulle,
 * négative ou de plus de 16 h) sont ignorés ici : la pré-paie les signale déjà comme contrôles bloquants.
 */
export function computeHoursDetail(year: number, month: number, segments: readonly WorkedSegment[], contracts: readonly WeeklyContract[], timeZone: string, rules: HoursRules = LEGAL_HOURS_RULES): Map<string, HoursDetail> {
  const { start, end } = monthBounds(year, month)
  const inMonth = (d: Date) => d.getTime() >= start.getTime() && d.getTime() < end.getTime()
  const acc = new Map<string, { month: number; night: number; holiday: number; mayDay: number; sunday: number; weeks: Map<string, number> }>()
  for (const s of segments) {
    const day = parseDay(s.day)
    if (!day) continue
    const minutes = Math.round((s.endAt.getTime() - s.startAt.getTime()) / 60_000)
    if (minutes <= 0 || minutes > MAX_WORK_MINUTES_PER_DAY) continue
    const a = acc.get(s.employeeId) ?? { month: 0, night: 0, holiday: 0, mayDay: 0, sunday: 0, weeks: new Map<string, number>() }
    acc.set(s.employeeId, a)
    const monday = formatDay(mondayOf(day))
    a.weeks.set(monday, (a.weeks.get(monday) ?? 0) + minutes)
    if (!inMonth(day)) continue
    a.month += minutes
    a.night += nightMinutes(s, timeZone, nightWindow(rules))
    // Lot 15 : un aller-retour compte pour son jour de travail (celui de l'arrivée) ; 11 jours fériés légaux de métropole,
    // lot 24 : ou les seuls jours retenus par la convention.
    // Lot 60 : à l'heure près sur le jour où elles tombent (un aller-retour qui passe minuit est coupé à minuit local).
    const segment = { startAt: s.startAt, endAt: s.endAt, breakMinutes: 0 }
    a.holiday += workMinutesOnDays(segment, timeZone, (d) => { const x = parseDay(d); return x !== null && isRetainedHoliday(x, rules) })
    // Lot 43 : le 1er mai, payé double s'il est travaillé, à part et quel que soit le choix des jours fériés.
    a.mayDay += workMinutesOnDays(segment, timeZone, isMayDay)
    // Lot 45 : le dimanche, à part (majoration selon la convention ou le contrat).
    a.sunday += workMinutesOnDays(segment, timeZone, isSunday)
  }
  const out = new Map<string, HoursDetail>()
  for (const [employeeId, a] of acc) {
    const own = contracts.filter((c) => c.employeeId === employeeId)
    let o25 = 0, o50 = 0, complementary = 0, complementary25 = 0, overTenthWeeks = 0, overThirdWeeks = 0
    for (const [mondayKey, total] of a.weeks) {
      const monday = parseDay(mondayKey) as Date, sunday = addDays(monday, 6)
      if (!inMonth(sunday)) continue
      const weekly = (contractAt(own, sunday) ?? contractAt(own, monday))?.weeklyMinutes
      if (weekly === undefined) continue
      // Lot 11 : pour un temps partiel, les heures entre le contrat et 35 h sont complémentaires, pas supplémentaires.
      const split = splitWeekExtra(total, weekly), extra = split.overtimeMinutes
      complementary += split.complementaryMinutes
      // Lot 22 : au-delà du dixième du contrat, les complémentaires sont majorées à 25 % (10 % en deçà).
      if (split.complementaryMinutes > 0) {
        const tiers = splitComplementaryWeek(split.complementaryMinutes, weekly, rules)
        complementary25 += tiers.at25Minutes
        if (tiers.overTenth) overTenthWeeks++
        if (tiers.overThird) overThirdWeeks++
      }
      // Lot 23 : un taux unique de la convention met toutes les heures supplémentaires sur la première part.
      const first = rules.overtimeRatePct === null ? Math.min(extra, OVERTIME_FIRST_TIER_MINUTES) : extra
      o25 += first
      o50 += extra - first
    }
    out.set(employeeId, { normalMinutes: Math.max(0, a.month - o25 - o50 - complementary), overtime25Minutes: o25, overtime50Minutes: o50, nightMinutes: a.night, complementaryMinutes: complementary, holidayMinutes: a.holiday, ...(a.mayDay > 0 ? { mayDayMinutes: a.mayDay } : {}), ...(a.sunday > 0 ? { sundayMinutes: a.sunday } : {}), ...(complementary > 0 ? { complementary25Minutes: complementary25, complementaryOverTenthWeeks: overTenthWeeks, ...(overThirdWeeks > 0 ? { complementaryOverThirdWeeks: overThirdWeeks } : {}) } : {}), ...(isLegalRules(rules) ? {} : { rules: { ...rules } }) })
  }
  return out
}

// ───────────────────────────── acomptes ─────────────────────────────

export const ADVANCE_STATUSES = ["PENDING", "APPROVED", "REJECTED"] as const
export type AdvanceStatus = (typeof ADVANCE_STATUSES)[number]
export const ADVANCE_STATUS_LABEL: Record<AdvanceStatus, string> = { PENDING: "En attente", APPROVED: "Accordé", REJECTED: "Refusé" }
export interface AdvanceDraft { year: number; month: number; amountCents: bigint; note: string | null }

/**
 * Lot 47 — heures supplémentaires pointées de chaque salarié depuis le 1er janvier de `year` jusqu'à la fin de `month` :
 * somme des parts à 25 % et 50 % des mois 1 à `month`, même calcul que la pré-paie (semaines entières, rattachées au
 * mois de leur dimanche). `segments` doit couvrir à partir du lundi de la semaine du 1er janvier.
 */
export function yearOvertimeMinutes(year: number, month: number, segments: readonly WorkedSegment[], contracts: readonly WeeklyContract[], timeZone: string, rules: HoursRules = LEGAL_HOURS_RULES): Map<string, number> {
  const out = new Map<string, number>()
  for (let m = 1; m <= month; m++) {
    for (const [id, d] of computeHoursDetail(year, m, segments, contracts, timeZone, rules)) {
      const extra = d.overtime25Minutes + d.overtime50Minutes
      if (extra > 0) out.set(id, (out.get(id) ?? 0) + extra)
    }
  }
  return out
}

/** Mois « AAAA-MM » (2000 à 2100), montant positif (10 000 000,00 € au plus), note facultative de 200 caractères au plus. */
export function planAdvance(input: { month: string; amount: string; note: string }): Plan<AdvanceDraft> {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(input.month)
  if (!m || Number(m[1]) < 2000 || Number(m[1]) > 2100) return ko(PAYROLL_DETAIL_ERRORS.month)
  const amount = parseAmount(input.amount)
  if (!amount.ok) return amount
  // eslint-disable-next-line no-control-regex
  const note = input.note.replace(/[\u0000-\u001f\u007f]/g, " ").trim()
  if (note.length > 200) return ko(PAYROLL_DETAIL_ERRORS.note)
  return { ok: true, value: { year: Number(m[1]), month: Number(m[2]), amountCents: amount.value, note: note || null } }
}
/** Mois proposés pour un acompte : le mois suivant, le mois en cours et les deux précédents (`today` en minuit UTC). */
export function advanceMonths(today: Date): string[] {
  const cur = today.getUTCFullYear() * 12 + today.getUTCMonth()
  return [1, 0, -1, -2].map((d) => `${Math.floor((cur + d) / 12)}-${String(((cur + d) % 12) + 1).padStart(2, "0")}`)
}

/** Lot 9 : mois qu'un salarié peut viser lui-même (mois en cours puis mois suivant). */
export function selfAdvanceMonths(today: Date): string[] {
  const cur = today.getUTCFullYear() * 12 + today.getUTCMonth()
  return [0, 1].map((d) => `${Math.floor((cur + d) / 12)}-${String(((cur + d) % 12) + 1).padStart(2, "0")}`)
}
/** Lot 9 : demandes en attente qu'un salarié peut avoir en même temps. */
export const MAX_PENDING_SELF_ADVANCES = 3

// ───────────────────────────── export pour le logiciel de paie ─────────────────────────────

export const PAYROLL_ELEMENTS = ["NORMAL_HOURS", "COMPLEMENTARY_HOURS", "COMPLEMENTARY_25", "OVERTIME_25", "OVERTIME_50", "NIGHT_HOURS", "HOLIDAY_HOURS", "ABS_VACATION", "ABS_SICK", "ABS_UNPAID", "ABS_TRAINING", "ABS_OTHER", "BONUS", "EXPENSE", "ADVANCE"] as const
export type PayrollElement = (typeof PAYROLL_ELEMENTS)[number]
export const ELEMENT_LABEL: Record<PayrollElement, string> = {
  NORMAL_HOURS: "Heures normales", COMPLEMENTARY_HOURS: "Heures complémentaires à 10 % (temps partiel)", COMPLEMENTARY_25: "Heures complémentaires à 25 % (au-delà du dixième du contrat)", OVERTIME_25: "Heures supplémentaires à 25 %", OVERTIME_50: "Heures supplémentaires à 50 %", NIGHT_HOURS: "Heures de nuit", HOLIDAY_HOURS: "Heures travaillées un jour férié",
  ABS_VACATION: "Congés payés (jours)", ABS_SICK: "Maladie (jours)", ABS_UNPAID: "Sans solde (jours)", ABS_TRAINING: "Formation (jours)", ABS_OTHER: "Autres absences, RTT et repos compensateur (jours)",
  BONUS: "Primes (€)", EXPENSE: "Frais (€)", ADVANCE: "Acomptes (€)",
}
/**
 * Lot 23 — libellé d'un élément selon les règles de la convention : avec un taux unique, les heures complémentaires
 * (ou supplémentaires) vont toutes sur le premier élément, et le second n'est plus utilisé.
 */
export function elementLabel(element: PayrollElement, rules: HoursRules = LEGAL_HOURS_RULES): string {
  if (rules.complementaryRatePct !== null) {
    if (element === "COMPLEMENTARY_HOURS") return `Heures complémentaires à ${rules.complementaryRatePct} % (taux unique de la convention)`
    if (element === "COMPLEMENTARY_25") return "Heures complémentaires à 25 % (non utilisé : taux unique de la convention)"
  }
  if (rules.overtimeRatePct !== null) {
    if (element === "OVERTIME_25") return `Heures supplémentaires à ${rules.overtimeRatePct} % (taux unique de la convention)`
    if (element === "OVERTIME_50") return "Heures supplémentaires à 50 % (non utilisé : taux unique de la convention)"
  }
  // Lot 24 : plage de nuit et jours fériés retenus par la convention.
  if (element === "NIGHT_HOURS" && (rules.nightStartMinute ?? null) !== null) {
    const w = nightWindow(rules)
    return `Heures de nuit (${hourLabel(w.startMinute)} – ${hourLabel(w.endMinute)}, votre convention)`
  }
  if (element === "HOLIDAY_HOURS" && (rules.holidayMask ?? null) !== null) return "Heures travaillées un jour férié (jours retenus par votre convention)"
  return ELEMENT_LABEL[element]
}
const CODE = /^[A-Za-z0-9_.-]{1,20}$/
export const isPayrollElement = (v: string): v is PayrollElement => (PAYROLL_ELEMENTS as readonly string[]).includes(v)
/** "" = à effacer ; sinon code ou matricule de 20 caractères au plus (lettres, chiffres, point, tiret, tiret bas). */
export function planCode(raw: string, error: string): Plan<string | null> {
  const v = raw.trim()
  if (v === "") return { ok: true, value: null }
  return CODE.test(v) ? { ok: true, value: v } : ko(error)
}

const ABSENCE_ELEMENT: Record<AbsenceKind, PayrollElement> = { VACATION: "ABS_VACATION", SICK: "ABS_SICK", UNPAID: "ABS_UNPAID", TRAINING: "ABS_TRAINING", OTHER: "ABS_OTHER" }
/** Valeurs exportables d'une ligne, zéros exclus. Sans détail des heures (période d'avant le lot 4) : aucune heure. */
export function elementValues(l: PrepayLine): { element: PayrollElement; value: string }[] {
  const out: { element: PayrollElement; value: string }[] = []
  const minutes = (element: PayrollElement, n: number) => { if (n > 0) out.push({ element, value: hoursDecimal(n) }) }
  if (l.hours) {
    minutes("NORMAL_HOURS", l.hours.normalMinutes); // Lot 22 : périodes d'avant ce lot sans la part à 25 % : tout reste sur l'élément « complémentaires ».
    const c25 = l.hours.complementary25Minutes ?? 0
    minutes("COMPLEMENTARY_HOURS", (l.hours.complementaryMinutes ?? 0) - c25); minutes("COMPLEMENTARY_25", c25); minutes("OVERTIME_25", l.hours.overtime25Minutes)
    minutes("OVERTIME_50", l.hours.overtime50Minutes); minutes("NIGHT_HOURS", l.hours.nightMinutes); minutes("HOLIDAY_HOURS", l.hours.holidayMinutes ?? 0)
  }
  for (const k of ABSENCE_KINDS) if (l.absenceDays[k] > 0) out.push({ element: ABSENCE_ELEMENT[k], value: daysPlain(l.absenceDays[k]) })
  const cents = (element: PayrollElement, c: string | undefined) => { if (c && c !== "0") out.push({ element, value: eurosPlain(c) }) }
  cents("BONUS", l.bonusCents); cents("EXPENSE", l.expenseCents); cents("ADVANCE", l.advanceCents)
  return out
}

export const EXPORT_HEADER = ["Matricule", "Code", "Valeur", "Date de début", "Date de fin"]
export interface PayrollExport {
  csv: string; rows: number
  /** Salariés ayant au moins une valeur mais pas de matricule (non exportés). */
  missingNumbers: string[]
  /** Éléments ayant au moins une valeur mais pas de code (non exportés). */
  missingCodes: PayrollElement[]
  /** Vrai si au moins une ligne n'a pas le détail des heures (période calculée sans le lot 4). */
  withoutHours: boolean
}
const frDay = (d: Date) => `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}/${d.getUTCFullYear()}`

/** Fichier d'import des variables du mois (séparateur « ; », CRLF, BOM UTF-8). Déterministe : ordre des lignes puis des éléments. */
export function buildPayrollExport(input: { year: number; month: number; lines: readonly PrepayLine[]; codes: Partial<Record<PayrollElement, string>>; numbers: ReadonlyMap<string, string> }): PayrollExport {
  const { start, end } = monthBounds(input.year, input.month)
  const from = frDay(start), to = frDay(addDays(end, -1))
  const rows: string[][] = [EXPORT_HEADER]
  const missingNumbers: string[] = [], missingCodes = new Set<PayrollElement>()
  let withoutHours = false
  for (const l of input.lines) {
    if (!l.hours) withoutHours = true
    const values = elementValues(l)
    if (values.length === 0) continue
    const number = input.numbers.get(l.employeeId)
    if (!number) missingNumbers.push(l.name)
    for (const v of values) {
      const exportCode = input.codes[v.element]
      if (!exportCode) { missingCodes.add(v.element); continue }
      if (number) rows.push([number, exportCode, v.value, from, to])
    }
  }
  return {
    csv: `﻿${rows.map((r) => r.map(csvCell).join(";")).join("\r\n")}\r\n`, rows: rows.length - 1,
    missingNumbers, missingCodes: PAYROLL_ELEMENTS.filter((e) => missingCodes.has(e)), withoutHours,
  }
}
