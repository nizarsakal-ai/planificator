/**
 * RGPD : durée de conservation des heures et pointages des salariés (registre A3 : « heures de pointage : 6 ans »,
 * Code de la sécurité sociale L243-16). Au-delà, les lignes sont supprimées.
 *
 * Supprimé, pour les MOIS ENTIERS terminés depuis plus de 6 ans (jour de travail < 1er jour du mois d'il y a 6 ans) :
 * - `timeclock_events` : chaque arrivée / départ (heures RH), y compris les pointages annulés ;
 * - `timeclocks` : ancien pointage arrivée / départ ;
 * - `attendance_days` : journée validée par le responsable (heures prévues, faites, retard, note).
 *
 * Jamais touché :
 * - les périodes de pré-paie (`payroll_periods`) et leur instantané figé à la clôture : ce sont les totaux du mois par
 *   salarié, transmis à la paie ; ils suivent la durée des pièces de paie et de la comptabilité, pas celle des pointages ;
 * - un mois dont la période de pré-paie de la société n'est PAS clôturée : la pré-paie recalcule ce mois à partir des
 *   pointages, on ne les retire donc pas tant que la période reste ouverte ;
 * - absences, contrats, planning, acomptes, variables de paie, fiches salariés.
 *
 * L'âge est calculé par la base (horloge du serveur PostgreSQL). Toutes sociétés. Par lots de 5 000 lignes, au plus
 * 20 lots par table et par passage (le reste part au passage suivant). Idempotent.
 * Désactivé par défaut : sans HR_HOURS_PURGE_ENABLED="true", rien n'est supprimé (suppression irréversible).
 * Aucune valeur n'est journalisée : seulement des compteurs.
 */
import type { PrismaClient } from "@prisma/client"

type Db = Pick<PrismaClient, "$executeRaw">
type Env = Record<string, string | undefined>

export const HR_HOURS_PURGE_FLAG_NAME = "HR_HOURS_PURGE_ENABLED"
export const HR_HOURS_RETENTION_YEARS = 6
export const HR_HOURS_PURGE_BATCH = 5000
export const HR_HOURS_PURGE_MAX_BATCHES = 20

export function isHrHoursPurgeEnabled(env: Env = process.env): boolean {
  return env[HR_HOURS_PURGE_FLAG_NAME] === "true"
}

export interface HrHoursPurgeSummary {
  eventsDeleted: number
  timeclocksDeleted: number
  attendanceDaysDeleted: number
  /** Faux si un plafond de lots a été atteint : il reste des lignes pour le prochain passage. */
  complete: boolean
}

const count = (n: unknown) => (typeof n === "number" ? n : Number(n))

async function drain(run: () => Promise<unknown>): Promise<{ total: number; complete: boolean }> {
  let total = 0
  for (let i = 0; i < HR_HOURS_PURGE_MAX_BATCHES; i++) {
    const n = count(await run())
    total += n
    if (n < HR_HOURS_PURGE_BATCH) return { total, complete: true }
  }
  return { total, complete: false }
}

/** Supprime les heures et pointages de plus de 6 ans (mois entiers, toutes sociétés). Idempotent. */
export async function purgeExpiredHrHours(db: Db): Promise<HrHoursPurgeSummary> {
  const years = HR_HOURS_RETENTION_YEARS
  const batch = HR_HOURS_PURGE_BATCH
  const events = await drain(() => db.$executeRaw`
    DELETE FROM "timeclock_events" WHERE "id" IN (
      SELECT e."id" FROM "timeclock_events" e
      WHERE e."day" < date_trunc('month', (now() AT TIME ZONE 'UTC') - make_interval(years => ${years}::int))::date
        AND NOT EXISTS (
          SELECT 1 FROM "payroll_periods" p
          WHERE p."companyId" = e."companyId" AND p."status"::text <> 'CLOSED'
            AND p."year" = extract(year FROM e."day")::int AND p."month" = extract(month FROM e."day")::int
        )
      LIMIT ${batch}::int
    )`)
  const timeclocks = await drain(() => db.$executeRaw`
    DELETE FROM "timeclocks" WHERE "id" IN (
      SELECT t."id" FROM "timeclocks" t
      WHERE t."date" < date_trunc('month', (now() AT TIME ZONE 'UTC') - make_interval(years => ${years}::int))::date
        AND NOT EXISTS (
          SELECT 1 FROM "payroll_periods" p
          WHERE p."companyId" = t."companyId" AND p."status"::text <> 'CLOSED'
            AND p."year" = extract(year FROM t."date")::int AND p."month" = extract(month FROM t."date")::int
        )
      LIMIT ${batch}::int
    )`)
  const days = await drain(() => db.$executeRaw`
    DELETE FROM "attendance_days" WHERE "id" IN (
      SELECT a."id" FROM "attendance_days" a
      WHERE a."day" < date_trunc('month', (now() AT TIME ZONE 'UTC') - make_interval(years => ${years}::int))::date
        AND NOT EXISTS (
          SELECT 1 FROM "payroll_periods" p
          WHERE p."companyId" = a."companyId" AND p."status"::text <> 'CLOSED'
            AND p."year" = extract(year FROM a."day")::int AND p."month" = extract(month FROM a."day")::int
        )
      LIMIT ${batch}::int
    )`)
  return {
    eventsDeleted: events.total,
    timeclocksDeleted: timeclocks.total,
    attendanceDaysDeleted: days.total,
    complete: events.complete && timeclocks.complete && days.complete,
  }
}
