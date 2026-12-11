/**
 * RGPD : effacement des positions GPS des pointages au bout de 2 mois (recommandation CNIL sur la géolocalisation
 * des salariés). Promis par la politique de confidentialité, le registre (A3) et la note aux salariés (docs/legal).
 *
 * - Seules les coordonnées sont effacées (mises à NULL) : les heures, le chantier et la ligne de pointage restent.
 * - L'âge est calculé par la base (horloge du serveur PostgreSQL), jamais par l'horloge de l'application.
 * - Concerne les deux modèles : `timeclock_events` (heures RH, un badgeage par ligne) et `timeclocks` (ancien
 *   pointage arrivée / départ). Toutes sociétés.
 * - Désactivé par défaut : sans TIMECLOCK_GPS_PURGE_ENABLED="true", rien n'est effacé (l'effacement est irréversible).
 * Aucune valeur n'est journalisée : seulement des compteurs.
 */
import type { PrismaClient } from "@prisma/client"

type Db = Pick<PrismaClient, "$executeRaw">
type Env = Record<string, string | undefined>

export const TIMECLOCK_GPS_PURGE_FLAG_NAME = "TIMECLOCK_GPS_PURGE_ENABLED"
export const TIMECLOCK_GPS_RETENTION_MONTHS = 2

export function isTimeclockGpsPurgeEnabled(env: Env = process.env): boolean {
  return env[TIMECLOCK_GPS_PURGE_FLAG_NAME] === "true"
}

export interface TimeclockGpsPurgeSummary {
  eventsCleared: number
  checkInsCleared: number
  checkOutsCleared: number
}

const count = (n: unknown) => (typeof n === "number" ? n : Number(n))

/** Efface les coordonnées des pointages vieux de plus de 2 mois. Idempotent : une ligne déjà effacée n'est pas recomptée. */
export async function purgeExpiredTimeclockPositions(db: Db): Promise<TimeclockGpsPurgeSummary> {
  const months = TIMECLOCK_GPS_RETENTION_MONTHS
  const eventsCleared = await db.$executeRaw`
    UPDATE "timeclock_events" SET "lat" = NULL, "lng" = NULL
    WHERE ("lat" IS NOT NULL OR "lng" IS NOT NULL)
      AND "at" < (now() AT TIME ZONE 'UTC') - make_interval(months => ${months}::int)`
  const checkInsCleared = await db.$executeRaw`
    UPDATE "timeclocks" SET "checkInLat" = NULL, "checkInLng" = NULL
    WHERE ("checkInLat" IS NOT NULL OR "checkInLng" IS NOT NULL)
      AND COALESCE("checkInAt", "createdAt") < (now() AT TIME ZONE 'UTC') - make_interval(months => ${months}::int)`
  const checkOutsCleared = await db.$executeRaw`
    UPDATE "timeclocks" SET "checkOutLat" = NULL, "checkOutLng" = NULL
    WHERE ("checkOutLat" IS NOT NULL OR "checkOutLng" IS NOT NULL)
      AND COALESCE("checkOutAt", "createdAt") < (now() AT TIME ZONE 'UTC') - make_interval(months => ${months}::int)`
  return {
    eventsCleared: count(eventsCleared),
    checkInsCleared: count(checkInsCleared),
    checkOutsCleared: count(checkOutsCleared),
  }
}
