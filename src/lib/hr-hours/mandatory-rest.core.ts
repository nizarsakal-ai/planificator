/**
 * Heures RH, lot 50 — repos compensateurs déjà pris dans l'année, convertis en heures, pour les déduire du repos
 * obligatoire dû au-delà du contingent annuel (lot 48).
 */
import { contractAt, parseDay, type ContractLike } from "@/lib/hr-hours/hr-hours.core"
import { countLeaveX100, type HalfDays } from "@/lib/hr-hours/leave.core"

/** Journée de repos sans contrat connu : 7 h (35 h ÷ 5). */
export const DEFAULT_REST_DAY_MINUTES = 7 * 60

export interface RestTaken extends HalfDays { employeeId: string; startDate: Date; endDate: Date }

/**
 * Minutes de repos compensateur prises par chaque salarié du 1er janvier de l'année de `to` jusqu'à `to` : jours
 * décomptés du lundi au vendredi (fériés exclus, demi-journées comprises) × durée d'une journée du contrat en vigueur à
 * `to` (durée hebdomadaire ÷ 5), 7 h sans contrat.
 */
export function compRestTakenMinutes(absences: readonly RestTaken[], contracts: readonly Pick<ContractLike, "employeeId" | "startDate" | "endDate" | "weeklyMinutes">[], to: Date): Map<string, number> {
  const window = { start: parseDay(`${to.getUTCFullYear()}-01-01`) as Date, end: to }
  const out = new Map<string, number>()
  for (const a of absences) {
    const x100 = countLeaveX100({ start: a.startDate, end: a.endDate, startsAfternoon: a.startsAfternoon, endsAtNoon: a.endsAtNoon }, "WORKING_DAYS_5", window)
    if (x100 <= 0) continue
    const weekly = contractAt(contracts.filter((c) => c.employeeId === a.employeeId), to)?.weeklyMinutes
    const day = weekly ? weekly / 5 : DEFAULT_REST_DAY_MINUTES
    out.set(a.employeeId, (out.get(a.employeeId) ?? 0) + Math.round((x100 * day) / 100))
  }
  return out
}

/** Repos obligatoire restant à donner : dû moins déjà pris, jamais négatif. */
export const remainingRestMinutes = (dueMinutes: number, takenMinutes: number) => Math.max(0, dueMinutes - takenMinutes)
