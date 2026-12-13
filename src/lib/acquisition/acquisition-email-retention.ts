/**
 * RGPD : durée de conservation des demandes clients reçues par e-mail et jamais transformées en chantier
 * (registre « e-mails reçus non transformés en chantier : 12 mois »).
 *
 * Pour chaque message reçu il y a plus de 12 mois (date de réception, horloge de la base) et NON transformé :
 * - le texte du corps est supprimé (ligne de `acquisition_message_contents`) ;
 * - les métadonnées brutes du message (`rawMetadata`) sont mises à NULL ;
 * - les coordonnées et le contenu proposés du brouillon (nom, adresse, contact, description, données extraites) sont mis à NULL.
 * Le message et le brouillon eux-mêmes restent (anti-doublon de l'import Gmail, journal des décisions, statuts).
 *
 * Jamais touché :
 * - un brouillon transformé ou en cours (`createdWorksiteId` renseigné, statut CONVERTED, APPROVED, PENDING_REVIEW,
 *   PENDING_EXTRACTION, EXTRACTING) : seuls REJECTED, FAILED, OBSOLETE ou « pas de brouillon » sont concernés ;
 * - un message encore en file (statut RECEIVED, ELIGIBLE, PROCESSING) : il pourrait encore donner un brouillon ;
 * - un brouillon relié à une opportunité commerciale (`opportunities.consultationDraftId`) ;
 * - un message dont une pièce jointe a été reprise dans un document (`documents.sourceAcquisitionAttachmentId`).
 * Hors périmètre : les pièces jointes (fichiers du stockage objet et `acquisition_attachment_upload_sources`), l'expéditeur
 * et l'objet du message, le journal des décisions.
 *
 * Désactivé par défaut : sans ACQUISITION_EMAILS_PURGE_ENABLED="true", rien n'est effacé (effacement irréversible).
 * Aucune valeur n'est journalisée : seulement des compteurs.
 */
import type { PrismaClient } from "@prisma/client"

type Db = Pick<PrismaClient, "$queryRaw">
type Env = Record<string, string | undefined>

export const ACQUISITION_EMAILS_PURGE_FLAG_NAME = "ACQUISITION_EMAILS_PURGE_ENABLED"
export const ACQUISITION_EMAIL_RETENTION_MONTHS = 12

export function isAcquisitionEmailsPurgeEnabled(env: Env = process.env): boolean {
  return env[ACQUISITION_EMAILS_PURGE_FLAG_NAME] === "true"
}

export interface AcquisitionEmailsPurgeSummary {
  contentsDeleted: number
  messagesCleared: number
  draftsCleared: number
}

const toNumber = (v: unknown): number => (typeof v === "number" ? v : Number(v ?? 0))

/** Efface le contenu des e-mails reçus non transformés de plus de 12 mois (toutes sociétés). Idempotent. */
export async function purgeExpiredAcquisitionEmails(db: Db): Promise<AcquisitionEmailsPurgeSummary> {
  const rows = await db.$queryRaw<Array<{ contents: unknown; messages: unknown; drafts: unknown }>>`
    WITH "expired" AS (
      SELECT m."id", m."companyId" FROM "acquisition_messages" m
      LEFT JOIN "worksite_import_drafts" d ON d."acquisitionMessageId" = m."id" AND d."companyId" = m."companyId"
      WHERE m."receivedAt" < (now() AT TIME ZONE 'UTC') - make_interval(months => ${ACQUISITION_EMAIL_RETENTION_MONTHS}::int)
        AND m."status"::text NOT IN ('RECEIVED', 'ELIGIBLE', 'PROCESSING')
        AND (d."id" IS NULL OR (d."createdWorksiteId" IS NULL AND d."status"::text IN ('REJECTED', 'FAILED', 'OBSOLETE')))
        AND (d."id" IS NULL OR NOT EXISTS (SELECT 1 FROM "opportunities" o WHERE o."consultationDraftId" = d."id"))
        AND NOT EXISTS (
          SELECT 1 FROM "acquisition_attachments" a JOIN "documents" doc ON doc."sourceAcquisitionAttachmentId" = a."id"
          WHERE a."acquisitionMessageId" = m."id" AND a."companyId" = m."companyId"
        )
    ), "contents" AS (
      DELETE FROM "acquisition_message_contents" c USING "expired" e
      WHERE c."acquisitionMessageId" = e."id" AND c."companyId" = e."companyId"
      RETURNING 1
    ), "messages" AS (
      UPDATE "acquisition_messages" m SET "rawMetadata" = NULL
      FROM "expired" e
      WHERE m."id" = e."id" AND m."companyId" = e."companyId" AND m."rawMetadata" IS NOT NULL
      RETURNING 1
    ), "drafts" AS (
      UPDATE "worksite_import_drafts" d SET
        "proposedClientName" = NULL, "proposedWorksiteName" = NULL, "proposedAddress" = NULL,
        "proposedPostalCode" = NULL, "proposedCity" = NULL, "proposedContactName" = NULL,
        "proposedContactEmail" = NULL, "proposedContactPhone" = NULL, "proposedDescription" = NULL,
        "extractedData" = NULL, "confidenceData" = NULL
      FROM "expired" e
      WHERE d."acquisitionMessageId" = e."id" AND d."companyId" = e."companyId"
        AND num_nonnulls(d."proposedClientName", d."proposedWorksiteName", d."proposedAddress", d."proposedPostalCode",
          d."proposedCity", d."proposedContactName", d."proposedContactEmail", d."proposedContactPhone",
          d."proposedDescription", d."extractedData", d."confidenceData") > 0
      RETURNING 1
    )
    SELECT (SELECT count(*) FROM "contents") AS "contents",
           (SELECT count(*) FROM "messages") AS "messages",
           (SELECT count(*) FROM "drafts") AS "drafts"`
  const r = rows[0]
  return {
    contentsDeleted: toNumber(r?.contents),
    messagesCleared: toNumber(r?.messages),
    draftsCleared: toNumber(r?.drafts),
  }
}
