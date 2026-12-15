/**
 * Heures RH, lot 23 — règles de la convention collective pour le calcul des heures (une par société).
 * Sans réglage : règle légale (Code du travail). Une convention ou un accord peut :
 *  - porter le plafond des heures complémentaires du dixième au tiers de la durée du contrat (L3123-20) ;
 *  - fixer un taux unique pour chaque heure complémentaire, 10 % au moins (L3123-21), au lieu de 10 % puis 25 % (L3123-29) ;
 *  - fixer un taux unique pour chaque heure supplémentaire, 10 % au moins (L3121-33), au lieu de 25 % puis 50 % (L3121-36).
 * Lot 24 — elle peut aussi :
 *  - fixer la plage des heures de nuit comptées et exportées (par défaut 21 h – 6 h, L3122-2 et L3122-20) ;
 *  - ne retenir que certains des 11 jours fériés légaux pour les heures « jour férié » (par exemple les seuls jours
 *    majorés par la convention : 1er janvier, 1er mai, 25 décembre).
 * Lot 53 — elle peut aussi fixer le contingent annuel d'heures supplémentaires (220 h par défaut, D3121-24 ; L3121-33).
 * Le taux saisi n'est pas vérifié contre le texte de la convention : c'est au responsable et à son cabinet de le confirmer.
 */
import type { Plan } from "@/lib/hr-hours/hr-hours.core"

export const COMPLEMENTARY_CAPS = ["TENTH", "THIRD"] as const
export type ComplementaryCap = (typeof COMPLEMENTARY_CAPS)[number]
export const COMPLEMENTARY_CAP_LABEL: Record<ComplementaryCap, string> = {
  TENTH: "Un dixième de la durée du contrat (règle légale)",
  THIRD: "Un tiers de la durée du contrat (si votre convention ou un accord le prévoit)",
}

export interface HoursRules {
  complementaryCap: ComplementaryCap
  /** Taux unique de chaque heure complémentaire ; `null` : règle légale (10 % jusqu'au dixième, 25 % au-delà). */
  complementaryRatePct: number | null
  /** Taux unique de chaque heure supplémentaire ; `null` : règle légale (25 % les 8 premières, 50 % au-delà). */
  overtimeRatePct: number | null
  /** Lot 24 — plage de nuit, en minutes depuis minuit (début, fin) ; `null` tous deux : 21 h – 6 h (règle légale). */
  nightStartMinute: number | null
  nightEndMinute: number | null
  /** Lot 24 — jours fériés retenus : bit i = i-e jour de `PUBLIC_HOLIDAY_NAMES` ; `null` : les 11 jours fériés légaux. */
  holidayMask: number | null
  /** Lot 53 — contingent annuel d'heures supplémentaires de la convention, en heures ; `null` ou absent : 220 h. */
  annualOvertimeQuotaHours?: number | null
}
export const LEGAL_HOURS_RULES: HoursRules = Object.freeze({ complementaryCap: "TENTH", complementaryRatePct: null, overtimeRatePct: null, nightStartMinute: null, nightEndMinute: null, holidayMask: null, annualOvertimeQuotaHours: null })

/** Lot 53 — contingent annuel légal (D3121-24) et bornes acceptées pour celui d'une convention. */
export const LEGAL_ANNUAL_QUOTA_HOURS = 220
export const MIN_ANNUAL_QUOTA_HOURS = 50
export const MAX_ANNUAL_QUOTA_HOURS = 600
const isQuota = (n: number) => Number.isInteger(n) && n >= MIN_ANNUAL_QUOTA_HOURS && n <= MAX_ANNUAL_QUOTA_HOURS
/** Lot 53 — contingent appliqué, en minutes (220 h si non réglé ou hors bornes). */
export function annualQuotaMinutes(r: Pick<HoursRules, "annualOvertimeQuotaHours"> = LEGAL_HOURS_RULES): number {
  const h = r.annualOvertimeQuotaHours ?? null
  return (h !== null && isQuota(h) ? h : LEGAL_ANNUAL_QUOTA_HOURS) * 60
}
/** Lot 53 — « contingent annuel légal de 220 h » ou « contingent annuel de 300 h fixé par votre convention ». */
export function quotaPhrase(r: Pick<HoursRules, "annualOvertimeQuotaHours"> = LEGAL_HOURS_RULES): string {
  const hours = annualQuotaMinutes(r) / 60
  return hours === LEGAL_ANNUAL_QUOTA_HOURS && (r.annualOvertimeQuotaHours ?? null) === null ? `contingent annuel légal de ${hours} h` : `contingent annuel de ${hours} h fixé par votre convention`
}

/** Lot 24 — plage de nuit légale (21 h – 6 h) et débuts / fins proposés (minuit = 0). */
export const LEGAL_NIGHT_START_MINUTE = 21 * 60
export const LEGAL_NIGHT_END_MINUTE = 6 * 60
export const NIGHT_START_CHOICES = [20 * 60, 21 * 60, 22 * 60, 23 * 60, 0] as const
export const NIGHT_END_CHOICES = [5 * 60, 6 * 60, 7 * 60] as const
/** Les 11 jours fériés légaux (bits 0 à 10). */
export const ALL_HOLIDAYS_MASK = 0b111_1111_1111
export const HOLIDAY_COUNT = 11

export const MIN_CONVENTION_RATE_PCT = 10
export const MAX_CONVENTION_RATE_PCT = 100
export const HOURS_RULES_ERRORS = {
  cap: "Choisissez le plafond des heures complémentaires.",
  complementaryRate: `Taux des heures complémentaires : un nombre entier de ${MIN_CONVENTION_RATE_PCT} à ${MAX_CONVENTION_RATE_PCT} %, ou vide pour la règle légale.`,
  overtimeRate: `Taux des heures supplémentaires : un nombre entier de ${MIN_CONVENTION_RATE_PCT} à ${MAX_CONVENTION_RATE_PCT} %, ou vide pour la règle légale.`,
  night: "Plage de nuit : choisissez un début (20 h à minuit) et une fin (5 h à 7 h).",
  holidays: "Jours fériés : choix inconnu.",
  quota: `Contingent annuel : un nombre entier d'heures de ${MIN_ANNUAL_QUOTA_HOURS} à ${MAX_ANNUAL_QUOTA_HOURS}, ou vide pour les 220 h légales.`,
} as const

export const isComplementaryCap = (v: unknown): v is ComplementaryCap => typeof v === "string" && (COMPLEMENTARY_CAPS as readonly string[]).includes(v)
export const isLegalRules = (r: HoursRules) => r.complementaryCap === "TENTH" && r.complementaryRatePct === null && r.overtimeRatePct === null
  && (r.nightStartMinute ?? null) === null && (r.nightEndMinute ?? null) === null && (r.holidayMask ?? null) === null && (r.annualOvertimeQuotaHours ?? null) === null

/** Lot 24 — plage de nuit appliquée (règle légale si non réglée). */
export function nightWindow(r: Pick<HoursRules, "nightStartMinute" | "nightEndMinute"> = LEGAL_HOURS_RULES): { startMinute: number; endMinute: number } {
  const start = r.nightStartMinute ?? null, end = r.nightEndMinute ?? null
  return start === null || end === null ? { startMinute: LEGAL_NIGHT_START_MINUTE, endMinute: LEGAL_NIGHT_END_MINUTE } : { startMinute: start, endMinute: end }
}
/** Lot 24 — le i-e jour férié légal (ordre de `PUBLIC_HOLIDAY_NAMES`) est-il retenu ? */
export const holidayRetained = (r: Pick<HoursRules, "holidayMask">, index: number) =>
  index >= 0 && index < HOLIDAY_COUNT && ((r.holidayMask ?? null) === null || ((r.holidayMask as number) & (1 << index)) !== 0)

const isNightStart = (n: number) => (NIGHT_START_CHOICES as readonly number[]).includes(n)
const isNightEnd = (n: number) => (NIGHT_END_CHOICES as readonly number[]).includes(n)
/** « 21 h », « minuit ». */
export const hourLabel = (minute: number) => (minute === 0 ? "minuit" : `${Math.floor(minute / 60)} h`)

function planRate(raw: string, error: string): Plan<number | null> {
  const v = raw.trim().replace(/\s*%$/, "")
  if (v === "") return { ok: true, value: null }
  if (!/^\d{1,3}$/.test(v)) return { ok: false, error }
  const n = Number(v)
  return n >= MIN_CONVENTION_RATE_PCT && n <= MAX_CONVENTION_RATE_PCT ? { ok: true, value: n } : { ok: false, error }
}

/** Lot 24 — plage de nuit saisie (minutes depuis minuit) ; vide ou 21 h – 6 h : règle légale (`null`). */
function planNight(startRaw: string | undefined, endRaw: string | undefined): Plan<{ nightStartMinute: number | null; nightEndMinute: number | null }> {
  const a = (startRaw ?? "").trim(), b = (endRaw ?? "").trim()
  if (a === "" && b === "") return { ok: true, value: { nightStartMinute: null, nightEndMinute: null } }
  if (!/^\d{1,4}$/.test(a) || !/^\d{1,4}$/.test(b)) return { ok: false, error: HOURS_RULES_ERRORS.night }
  const start = Number(a), end = Number(b)
  if (!isNightStart(start) || !isNightEnd(end)) return { ok: false, error: HOURS_RULES_ERRORS.night }
  return start === LEGAL_NIGHT_START_MINUTE && end === LEGAL_NIGHT_END_MINUTE
    ? { ok: true, value: { nightStartMinute: null, nightEndMinute: null } }
    : { ok: true, value: { nightStartMinute: start, nightEndMinute: end } }
}
/** Lot 24 — jours fériés cochés (indices 0 à 10) ; `undefined` (formulaire sans la liste) ou les 11 : règle légale. */
function planHolidays(raw: readonly string[] | undefined): Plan<number | null> {
  if (raw === undefined) return { ok: true, value: null }
  let mask = 0
  for (const v of raw) {
    if (!/^\d{1,2}$/.test(v.trim()) || Number(v) >= HOLIDAY_COUNT) return { ok: false, error: HOURS_RULES_ERRORS.holidays }
    mask |= 1 << Number(v)
  }
  return { ok: true, value: mask === ALL_HOLIDAYS_MASK ? null : mask }
}

/** Lot 53 — contingent saisi en heures ; vide ou 220 : règle légale (`null`). */
function planQuota(raw: string | undefined): Plan<number | null> {
  const v = (raw ?? "").trim().replace(/\s*h$/i, "")
  if (v === "") return { ok: true, value: null }
  if (!/^\d{1,4}$/.test(v) || !isQuota(Number(v))) return { ok: false, error: HOURS_RULES_ERRORS.quota }
  return { ok: true, value: Number(v) === LEGAL_ANNUAL_QUOTA_HOURS ? null : Number(v) }
}

/** Saisie du formulaire → règles. Un taux vide garde la règle légale ; sans plage de nuit ni liste de jours fériés aussi. */
export function planHoursRules(input: { cap: string; complementaryRate: string; overtimeRate: string; nightStart?: string; nightEnd?: string; holidays?: readonly string[]; annualQuota?: string }): Plan<HoursRules> {
  if (!isComplementaryCap(input.cap)) return { ok: false, error: HOURS_RULES_ERRORS.cap }
  const c = planRate(input.complementaryRate, HOURS_RULES_ERRORS.complementaryRate)
  if (!c.ok) return c
  const o = planRate(input.overtimeRate, HOURS_RULES_ERRORS.overtimeRate)
  if (!o.ok) return o
  const n = planNight(input.nightStart, input.nightEnd)
  if (!n.ok) return n
  const h = planHolidays(input.holidays)
  if (!h.ok) return h
  const q = planQuota(input.annualQuota)
  if (!q.ok) return q
  return { ok: true, value: { complementaryCap: input.cap, complementaryRatePct: c.value, overtimeRatePct: o.value, ...n.value, holidayMask: h.value, annualOvertimeQuotaHours: q.value } }
}

/** Ligne enregistrée (ou absente) → règles ; une valeur hors bornes retombe sur la règle légale. */
export function rulesFromRow(row: { complementaryCap: string; complementaryRatePct: number | null; overtimeRatePct: number | null; nightStartMinute?: number | null; nightEndMinute?: number | null; holidayMask?: number | null; annualOvertimeQuotaHours?: number | null } | null | undefined): HoursRules {
  if (!row) return LEGAL_HOURS_RULES
  const rate = (n: number | null) => (n !== null && Number.isInteger(n) && n >= MIN_CONVENTION_RATE_PCT && n <= MAX_CONVENTION_RATE_PCT ? n : null)
  const start = row.nightStartMinute ?? null, end = row.nightEndMinute ?? null
  const night = start !== null && end !== null && isNightStart(start) && isNightEnd(end) ? { nightStartMinute: start, nightEndMinute: end } : { nightStartMinute: null, nightEndMinute: null }
  const mask = row.holidayMask ?? null
  const quota = row.annualOvertimeQuotaHours ?? null
  return {
    complementaryCap: isComplementaryCap(row.complementaryCap) ? row.complementaryCap : "TENTH", complementaryRatePct: rate(row.complementaryRatePct), overtimeRatePct: rate(row.overtimeRatePct),
    ...night, holidayMask: mask !== null && Number.isInteger(mask) && mask >= 0 && mask < ALL_HOLIDAYS_MASK ? mask : null,
    annualOvertimeQuotaHours: quota !== null && isQuota(quota) && quota !== LEGAL_ANNUAL_QUOTA_HOURS ? quota : null,
  }
}

/** Phrase courte qui dit les règles appliquées, pour les notes des écrans et du classeur Excel. */
export function rulesSentence(r: HoursRules): string {
  const complementary = r.complementaryRatePct === null
    ? "heures complémentaires majorées de 10 % jusqu'au dixième de la durée du contrat, de 25 % au-delà"
    : `heures complémentaires majorées de ${r.complementaryRatePct} % (taux unique de la convention)`
  const cap = r.complementaryCap === "THIRD" ? "plafond porté au tiers du contrat par la convention" : "plafond légal d'un dixième du contrat"
  const overtime = r.overtimeRatePct === null
    ? "heures supplémentaires à 25 % les 8 premières, 50 % au-delà"
    : `heures supplémentaires majorées de ${r.overtimeRatePct} % (taux unique de la convention)`
  return `${isLegalRules(r) ? "Règle légale" : "Règles de votre convention"} : ${complementary} ; ${cap} ; ${overtime}.`
}

/** Lot 24 — phrase qui dit la plage de nuit et les jours fériés retenus. `names` : noms des 11 jours, dans l'ordre. */
export function timeRulesSentence(r: Pick<HoursRules, "nightStartMinute" | "nightEndMinute" | "holidayMask">, names: readonly string[]): string {
  const w = nightWindow(r)
  const legalNight = (r.nightStartMinute ?? null) === null
  const night = `Heures de nuit : de ${hourLabel(w.startMinute)} à ${hourLabel(w.endMinute)}${legalNight ? " (règle légale)" : " (votre convention)"}, pauses non déduites.`
  const mask = r.holidayMask ?? null
  const retained = names.filter((_, i) => holidayRetained(r, i))
  const holiday = mask === null
    ? "Jour férié : les 11 jours fériés légaux (métropole)."
    : retained.length === 0 ? "Jour férié : aucun jour retenu par votre convention." : `Jour férié : jours retenus par votre convention (${retained.join(", ")}).`
  return `${night} ${holiday}`
}
