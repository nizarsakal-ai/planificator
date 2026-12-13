/**
 * RGPD : durée de conservation des extraits d'e-mails de réservation Booking (`pending_accommodations.rawEmailSnippet`).
 *
 * - Met l'extrait à NULL 12 mois après la fin du séjour (ou après la création de la ligne si la date de fin est inconnue).
 * - Seules les réservations traitées (CONFIRMED ou DISMISSED) sont concernées : une réservation encore PENDING relancerait
 *   la lecture du message Gmail par le traitement automatique.
 * - Le séjour lui-même (`accommodations`, utilisé pour le coût des chantiers) et le reste de la réservation détectée restent :
 *   `accommodations` n'a pas de champ d'extrait d'e-mail.
 * - L'âge est calculé par la base (horloge du serveur PostgreSQL), jamais par l'horloge de l'application.
 * - Désactivé par défaut : sans BOOKING_SNIPPETS_PURGE_ENABLED="true", rien n'est effacé (effacement irréversible).
 * Aucune valeur n'est journalisée : seulement des compteurs.
 */
import type { PrismaClient } from "@prisma/client"

type Db = Pick<PrismaClient, "$executeRaw">
type Env = Record<string, string | undefined>

export const BOOKING_SNIPPETS_PURGE_FLAG_NAME = "BOOKING_SNIPPETS_PURGE_ENABLED"
export const BOOKING_SNIPPET_RETENTION_MONTHS = 12

export function isBookingSnippetsPurgeEnabled(env: Env = process.env): boolean {
  return env[BOOKING_SNIPPETS_PURGE_FLAG_NAME] === "true"
}

export interface BookingSnippetsPurgeSummary { snippetsCleared: number }

/** Efface les extraits d'e-mails Booking de plus de 12 mois après la fin du séjour (toutes sociétés). Idempotent. */
export async function purgeExpiredBookingSnippets(db: Db): Promise<BookingSnippetsPurgeSummary> {
  const cleared = await db.$executeRaw`
    UPDATE "pending_accommodations" SET "rawEmailSnippet" = NULL
    WHERE "rawEmailSnippet" IS NOT NULL
      AND "status"::text IN ('CONFIRMED', 'DISMISSED')
      AND COALESCE("endDate", "createdAt"::date) < ((now() AT TIME ZONE 'UTC') - make_interval(months => ${BOOKING_SNIPPET_RETENTION_MONTHS}::int))::date`
  return { snippetsCleared: typeof cleared === "number" ? cleared : Number(cleared) }
}
