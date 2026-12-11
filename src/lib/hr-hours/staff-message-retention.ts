/**
 * RGPD : durée de conservation des messages de la messagerie interne (registre A15, politique de confidentialité §6).
 *
 * - Supprime les messages de plus d'un an, et le contenu de leurs pièces jointes (lot 18) dans la même instruction. Les conversations et leurs participants restent (une conversation vide
 *   affiche simplement « aucun message »). Les notifications ne contiennent jamais le texte d'un message.
 * - L'âge est calculé par la base (horloge du serveur PostgreSQL), jamais par l'horloge de l'application.
 * - Désactivé par défaut : sans STAFF_MESSAGES_PURGE_ENABLED="true", rien n'est supprimé (suppression irréversible).
 * Aucune valeur n'est journalisée : seulement des compteurs.
 */
import type { PrismaClient } from "@prisma/client"

type Db = Pick<PrismaClient, "$executeRaw">
type Env = Record<string, string | undefined>

export const STAFF_MESSAGES_PURGE_FLAG_NAME = "STAFF_MESSAGES_PURGE_ENABLED"
export const STAFF_MESSAGE_RETENTION_DAYS = 365

export function isStaffMessagesPurgeEnabled(env: Env = process.env): boolean {
  return env[STAFF_MESSAGES_PURGE_FLAG_NAME] === "true"
}

export interface StaffMessagesPurgeSummary { messagesDeleted: number }

/** Supprime les messages de plus d'un an (toutes sociétés). Idempotent. */
export async function purgeExpiredStaffMessages(db: Db): Promise<StaffMessagesPurgeSummary> {
  const deleted = await db.$executeRaw`
    WITH "expired" AS (
      SELECT "id" FROM "staff_messages"
      WHERE "createdAt" < (now() AT TIME ZONE 'UTC') - make_interval(days => ${STAFF_MESSAGE_RETENTION_DAYS}::int)
    ), "files" AS (
      DELETE FROM "staff_message_files" WHERE "messageId" IN (SELECT "id" FROM "expired")
    )
    DELETE FROM "staff_messages" WHERE "id" IN (SELECT "id" FROM "expired")`
  return { messagesDeleted: typeof deleted === "number" ? deleted : Number(deleted) }
}
