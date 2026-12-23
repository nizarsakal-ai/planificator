/**
 * Planificator Pilote, lot S6 (23/12/2026) : temps humain par société cliente et par mois, l'indicateur clé du service
 * (objectif : moins de 30 minutes par client et par mois). Aucune saisie : le temps est estimé à partir des « vérifié »
 * de la file de contrôle (lot S2), sans nouvelle table.
 *
 * Règle d'estimation, par opérateur et dans l'ordre des contrôles :
 * - un contrôle qui suit le précédent de moins de PAUSE_MINUTES compte le temps écoulé depuis ce précédent ;
 * - sinon (premier contrôle d'une séance, après une pause), il compte FIRST_CHECK_MINUTES forfaitaires.
 * Le temps va à la société de l'élément contrôlé. C'est une estimation : le temps passé hors de la file n'est pas compté.
 */
import { BUSINESS_TIMEZONE, businessDay } from "@/lib/time/business-day"
import { monthDays, type MissionMonth } from "@/lib/pilot-mission/mission.core"

export const PAUSE_MINUTES = 10
export const FIRST_CHECK_MINUTES = 2
export const TARGET_MINUTES = 30

export interface CheckFact { companyId: string; checkedById: string; checkedAt: Date }
export interface CompanyTime { companyId: string; companyName: string; checks: number; seconds: number; overTarget: boolean }

const MIN = 60

/** Contrôles du mois (jour civil de Paris) seulement. Le temps d'un contrôle se mesure aussi depuis un contrôle du mois précédent. */
export function humanTimeByCompany(checks: readonly CheckFact[], companies: ReadonlyMap<string, string>, m: MissionMonth): CompanyTime[] {
  const { from, to } = monthDays(m)
  const inMonth = (d: Date) => {
    const day = businessDay(d, BUSINESS_TIMEZONE)
    return day >= from && day < to
  }
  const byUser = new Map<string, CheckFact[]>()
  for (const c of checks) {
    const list = byUser.get(c.checkedById) ?? []
    list.push(c)
    byUser.set(c.checkedById, list)
  }
  const totals = new Map<string, { checks: number; seconds: number }>()
  for (const list of byUser.values()) {
    list.sort((a, b) => a.checkedAt.getTime() - b.checkedAt.getTime())
    let previous: Date | null = null
    for (const c of list) {
      const gap: number | null = previous ? (c.checkedAt.getTime() - previous.getTime()) / 1000 : null
      previous = c.checkedAt
      if (!inMonth(c.checkedAt)) continue
      const seconds = gap !== null && gap >= 0 && gap <= PAUSE_MINUTES * MIN ? gap : FIRST_CHECK_MINUTES * MIN
      const t = totals.get(c.companyId) ?? { checks: 0, seconds: 0 }
      t.checks += 1
      t.seconds += Math.round(seconds)
      totals.set(c.companyId, t)
    }
  }
  return [...totals.entries()]
    .map(([companyId, t]) => ({ companyId, companyName: companies.get(companyId) ?? "Société inconnue", ...t, overTarget: t.seconds > TARGET_MINUTES * MIN }))
    .sort((a, b) => b.seconds - a.seconds || a.companyName.localeCompare(b.companyName, "fr"))
}

/** « 0 min », « 12 min », « 1 h 05 ». Arrondi à la minute supérieure : une minute entamée compte. */
export function formatMinutes(seconds: number): string {
  const total = Math.ceil(seconds / MIN)
  if (total < 60) return `${total} min`
  return `${Math.floor(total / 60)} h ${String(total % 60).padStart(2, "0")}`
}
