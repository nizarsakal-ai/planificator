/**
 * Heures RH, lot 23 — règles de la convention collective pour le calcul des heures (une par société).
 * Sans réglage : règle légale (Code du travail). Une convention ou un accord peut :
 *  - porter le plafond des heures complémentaires du dixième au tiers de la durée du contrat (L3123-20) ;
 *  - fixer un taux unique pour chaque heure complémentaire, 10 % au moins (L3123-21), au lieu de 10 % puis 25 % (L3123-29) ;
 *  - fixer un taux unique pour chaque heure supplémentaire, 10 % au moins (L3121-33), au lieu de 25 % puis 50 % (L3121-36).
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
}
export const LEGAL_HOURS_RULES: HoursRules = Object.freeze({ complementaryCap: "TENTH", complementaryRatePct: null, overtimeRatePct: null })

export const MIN_CONVENTION_RATE_PCT = 10
export const MAX_CONVENTION_RATE_PCT = 100
export const HOURS_RULES_ERRORS = {
  cap: "Choisissez le plafond des heures complémentaires.",
  complementaryRate: `Taux des heures complémentaires : un nombre entier de ${MIN_CONVENTION_RATE_PCT} à ${MAX_CONVENTION_RATE_PCT} %, ou vide pour la règle légale.`,
  overtimeRate: `Taux des heures supplémentaires : un nombre entier de ${MIN_CONVENTION_RATE_PCT} à ${MAX_CONVENTION_RATE_PCT} %, ou vide pour la règle légale.`,
} as const

export const isComplementaryCap = (v: unknown): v is ComplementaryCap => typeof v === "string" && (COMPLEMENTARY_CAPS as readonly string[]).includes(v)
export const isLegalRules = (r: HoursRules) => r.complementaryCap === "TENTH" && r.complementaryRatePct === null && r.overtimeRatePct === null

function planRate(raw: string, error: string): Plan<number | null> {
  const v = raw.trim().replace(/\s*%$/, "")
  if (v === "") return { ok: true, value: null }
  if (!/^\d{1,3}$/.test(v)) return { ok: false, error }
  const n = Number(v)
  return n >= MIN_CONVENTION_RATE_PCT && n <= MAX_CONVENTION_RATE_PCT ? { ok: true, value: n } : { ok: false, error }
}

/** Saisie du formulaire → règles. Un taux vide garde la règle légale. */
export function planHoursRules(input: { cap: string; complementaryRate: string; overtimeRate: string }): Plan<HoursRules> {
  if (!isComplementaryCap(input.cap)) return { ok: false, error: HOURS_RULES_ERRORS.cap }
  const c = planRate(input.complementaryRate, HOURS_RULES_ERRORS.complementaryRate)
  if (!c.ok) return c
  const o = planRate(input.overtimeRate, HOURS_RULES_ERRORS.overtimeRate)
  if (!o.ok) return o
  return { ok: true, value: { complementaryCap: input.cap, complementaryRatePct: c.value, overtimeRatePct: o.value } }
}

/** Ligne enregistrée (ou absente) → règles ; une valeur hors bornes retombe sur la règle légale. */
export function rulesFromRow(row: { complementaryCap: string; complementaryRatePct: number | null; overtimeRatePct: number | null } | null | undefined): HoursRules {
  if (!row) return LEGAL_HOURS_RULES
  const rate = (n: number | null) => (n !== null && Number.isInteger(n) && n >= MIN_CONVENTION_RATE_PCT && n <= MAX_CONVENTION_RATE_PCT ? n : null)
  return { complementaryCap: isComplementaryCap(row.complementaryCap) ? row.complementaryCap : "TENTH", complementaryRatePct: rate(row.complementaryRatePct), overtimeRatePct: rate(row.overtimeRatePct) }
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
