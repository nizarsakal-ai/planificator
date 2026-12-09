/**
 * RGPD : durée de conservation des propositions de remplacement (registre A16).
 *
 * - Supprime les propositions terminées (acceptées, refusées ou annulées) dont le créneau s'est fini il y a plus d'un an.
 *   Une proposition encore en attente n'est jamais supprimée. Le créneau du planning lui-même reste (temps de travail).
 * - L'âge est calculé par la base (horloge du serveur PostgreSQL).
 * - Désactivé par défaut : sans SHIFT_OFFERS_PURGE_ENABLED="true", rien n'est supprimé (suppression irréversible).
 * Les disponibilités (jours et plages de la semaine) sont des préférences en cours : elles restent tant que le salarié
 * les garde, sans purge par l'âge.
 */
import type { PrismaClient } from "@prisma/client"

type Db = Pick<PrismaClient, "$executeRaw">
type Env = Record<string, string | undefined>

export const SHIFT_OFFERS_PURGE_FLAG_NAME = "SHIFT_OFFERS_PURGE_ENABLED"
export const SHIFT_OFFER_RETENTION_DAYS = 365

export function isShiftOffersPurgeEnabled(env: Env = process.env): boolean {
  return env[SHIFT_OFFERS_PURGE_FLAG_NAME] === "true"
}

export interface ShiftOffersPurgeSummary { offersDeleted: number }

/** Supprime les propositions terminées dont le créneau a fini depuis plus d'un an (toutes sociétés). Idempotent. */
export async function purgeExpiredShiftOffers(db: Db): Promise<ShiftOffersPurgeSummary> {
  const deleted = await db.$executeRaw`
    DELETE FROM "shift_offers" o
    USING "work_shifts" s
    WHERE s."id" = o."shiftId"
      AND o."status" <> 'PENDING'
      AND s."endAt" < (now() AT TIME ZONE 'UTC') - make_interval(days => ${SHIFT_OFFER_RETENTION_DAYS}::int)`
  return { offersDeleted: typeof deleted === "number" ? deleted : Number(deleted) }
}
