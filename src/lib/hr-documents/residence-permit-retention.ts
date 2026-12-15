/**
 * RGPD : durée de conservation des titres de séjour des salariés (registre A6 : copies des titres de travail gardées
 * 5 ans après le départ du salarié, Code du travail D1221-24 et R1221-26). Au-delà, ils sont effacés.
 *
 * Date de départ retenue (seule date fiable dans l'application) : la fin du DERNIER contrat du salarié dans la société.
 * Un salarié n'est concerné que si les trois conditions sont réunies :
 * - sa fiche est désactivée (`employees.active = false`) ;
 * - il a au moins un contrat, et aucun contrat en cours (aucune date de fin vide) ;
 * - la fin de son dernier contrat date de plus de 5 ans (horloge de la base).
 * Sans contrat, ou avec un contrat sans date de fin : aucune date de départ fiable, rien n'est effacé.
 *
 * Effacé pour un salarié concerné :
 * - chaque document RH de catégorie « Titre de séjour » (RESIDENCE_PERMIT) : le fichier sur le Google Drive privé RH de
 *   la société (toutes ses versions), puis la ligne du document et ses traces (historique, accusés, avis, remises) ;
 *   un message RH qui citait le document reste, sans lien vers lui ;
 * - les échéances liées à ce document (date d'expiration du titre) et leurs rappels ;
 * - les échéances saisies à la main dont le libellé parle d'un titre de séjour ou d'une carte de résident ;
 * - sur la fiche préremplie depuis la pièce d'identité : date d'expiration, fin du numéro, nationalité, empreinte du fichier.
 *
 * Sécurité du fichier : si le Drive de la société n'est pas joignable, si le dossier RH n'y est plus, ou si le fichier n'est
 * plus rangé dans ce dossier, le document est laissé intact (ligne et fichier) et recompté au passage suivant : on
 * n'efface jamais la ligne en laissant un fichier orphelin.
 *
 * Jamais touché : les autres documents RH (bulletins, contrats, pièces d'identité, passeports…), la fiche salarié, les
 * contrats, les heures, la paie.
 *
 * Toutes sociétés, par lots de 100 salariés (au plus 10 lots par passage). Idempotent.
 * Désactivé par défaut : sans RESIDENCE_PERMIT_PURGE_ENABLED="true", rien n'est effacé (effacement irréversible).
 * Aucune valeur n'est journalisée : seulement des compteurs.
 */
import type { PrismaClient } from "@prisma/client"

type Env = Record<string, string | undefined>
type Tx = Pick<PrismaClient, "$executeRaw">
export type ResidencePermitDb = Pick<PrismaClient, "$queryRaw" | "$executeRaw"> & {
  $transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T>
}

/** Résultat de l'effacement d'un fichier : supprimé, déjà absent, ou à laisser (Drive indisponible / fichier déplacé). */
export type FileErasure = "DELETED" | "ABSENT" | "KEEP"
export type ResidencePermitFileEraser = (companyId: string, rootId: string, fileId: string) => Promise<FileErasure>

export const RESIDENCE_PERMIT_PURGE_FLAG_NAME = "RESIDENCE_PERMIT_PURGE_ENABLED"
export const RESIDENCE_PERMIT_CATEGORY = "RESIDENCE_PERMIT"
export const RESIDENCE_PERMIT_RETENTION_YEARS = 5
export const RESIDENCE_PERMIT_PURGE_BATCH = 100
export const RESIDENCE_PERMIT_PURGE_MAX_BATCHES = 10
/** Libellé d'échéance saisi à la main qui désigne un titre de séjour. */
export const RESIDENCE_PERMIT_LABEL_PATTERN = "titre[[:space:]]+de[[:space:]]+s[eé]jour|carte[[:space:]]+de[[:space:]]+r[eé]sident"

export function isResidencePermitPurgeEnabled(env: Env = process.env): boolean {
  return env[RESIDENCE_PERMIT_PURGE_FLAG_NAME] === "true"
}

export interface ResidencePermitPurgeSummary {
  employeesProcessed: number
  documentsDeleted: number
  filesDeleted: number
  documentsKept: number
  deadlinesDeleted: number
  draftsCleared: number
  complete: boolean
}

const n = (v: unknown) => (typeof v === "number" ? v : Number(v ?? 0))

/** Efface les titres de séjour des salariés partis depuis plus de 5 ans (toutes sociétés). Idempotent. */
export async function purgeExpiredResidencePermits(db: ResidencePermitDb, eraseFile: ResidencePermitFileEraser): Promise<ResidencePermitPurgeSummary> {
  const years = RESIDENCE_PERMIT_RETENTION_YEARS
  const s: ResidencePermitPurgeSummary = { employeesProcessed: 0, documentsDeleted: 0, filesDeleted: 0, documentsKept: 0, deadlinesDeleted: 0, draftsCleared: 0, complete: true }
  let after = { companyId: "", id: "" }
  for (let i = 0; ; i++) {
    if (i >= RESIDENCE_PERMIT_PURGE_MAX_BATCHES) { s.complete = false; break }
    const employees = await db.$queryRaw<Array<{ id: string; companyId: string }>>`
      SELECT e."id", e."companyId" FROM "employees" e
      WHERE e."active" = false
        AND (e."companyId", e."id") > (${after.companyId}, ${after.id})
        AND NOT EXISTS (SELECT 1 FROM "employee_contracts" c WHERE c."employeeId" = e."id" AND c."companyId" = e."companyId" AND c."endDate" IS NULL)
        AND (SELECT max(c."endDate") FROM "employee_contracts" c WHERE c."employeeId" = e."id" AND c."companyId" = e."companyId")
            < ((now() AT TIME ZONE 'UTC') - make_interval(years => ${years}::int))::date
        AND (
          EXISTS (SELECT 1 FROM "hr_documents" d WHERE d."employeeId" = e."id" AND d."companyId" = e."companyId" AND d."category" = ${RESIDENCE_PERMIT_CATEGORY})
          OR EXISTS (SELECT 1 FROM "employee_deadlines" l WHERE l."employeeId" = e."id" AND l."companyId" = e."companyId" AND l."label" ~* ${RESIDENCE_PERMIT_LABEL_PATTERN})
          OR EXISTS (SELECT 1 FROM "hr_employee_drafts" f WHERE f."employeeId" = e."id" AND f."companyId" = e."companyId"
                     AND num_nonnulls(f."identityExpiry", f."documentNumberEnd", f."nationality", f."sourceSha256") > 0)
        )
      ORDER BY e."companyId", e."id"
      LIMIT ${RESIDENCE_PERMIT_PURGE_BATCH}::int`
    for (const e of employees) {
      await purgeEmployee(db, eraseFile, e, s)
      s.employeesProcessed++
    }
    if (employees.length < RESIDENCE_PERMIT_PURGE_BATCH) break
    after = employees[employees.length - 1]
  }
  return s
}

async function purgeEmployee(db: ResidencePermitDb, eraseFile: ResidencePermitFileEraser, e: { id: string; companyId: string }, s: ResidencePermitPurgeSummary) {
  const docs = await db.$queryRaw<Array<{ id: string; rootId: string; files: string[] }>>`
    SELECT d."id", d."rootId",
      ARRAY(SELECT DISTINCT x FROM unnest(array_append(ARRAY(SELECT v."driveFileId" FROM "hr_document_events" v
        WHERE v."documentId" = d."id" AND v."companyId" = d."companyId" AND v."driveFileId" IS NOT NULL), d."driveFileId")) AS x ORDER BY x) AS "files"
    FROM "hr_documents" d
    WHERE d."employeeId" = ${e.id} AND d."companyId" = ${e.companyId} AND d."category" = ${RESIDENCE_PERMIT_CATEGORY}
    ORDER BY d."id"`
  for (const doc of docs) {
    let keep = false
    let deleted = 0
    for (const fileId of doc.files) {
      const r = await eraseFile(e.companyId, doc.rootId, fileId)
      if (r === "KEEP") { keep = true; break }
      if (r === "DELETED") deleted++
    }
    s.filesDeleted += deleted
    if (keep) { s.documentsKept++; continue }
    const removed = await db.$transaction(async (tx) => {
      await tx.$executeRaw`
        DELETE FROM "employee_deadline_reminders" r USING "employee_deadlines" l
        WHERE r."deadlineId" = l."id" AND r."companyId" = l."companyId" AND l."documentId" = ${doc.id} AND l."companyId" = ${e.companyId}`
      const deadlines = await tx.$executeRaw`DELETE FROM "employee_deadlines" WHERE "documentId" = ${doc.id} AND "companyId" = ${e.companyId}`
      await tx.$executeRaw`UPDATE "hr_messages" SET "documentId" = NULL WHERE "documentId" = ${doc.id} AND "companyId" = ${e.companyId}`
      await tx.$executeRaw`DELETE FROM "hr_document_events" WHERE "documentId" = ${doc.id} AND "companyId" = ${e.companyId}`
      await tx.$executeRaw`DELETE FROM "hr_document_receipts" WHERE "documentId" = ${doc.id} AND "companyId" = ${e.companyId}`
      await tx.$executeRaw`DELETE FROM "hr_document_notices" WHERE "documentId" = ${doc.id} AND "companyId" = ${e.companyId}`
      await tx.$executeRaw`DELETE FROM "hr_document_accesses" WHERE "documentId" = ${doc.id} AND "companyId" = ${e.companyId}`
      const document = await tx.$executeRaw`
        DELETE FROM "hr_documents" WHERE "id" = ${doc.id} AND "companyId" = ${e.companyId} AND "category" = ${RESIDENCE_PERMIT_CATEGORY}`
      return { deadlines: n(deadlines), document: n(document) }
    })
    s.deadlinesDeleted += removed.deadlines
    s.documentsDeleted += removed.document
  }
  const rest = await db.$transaction(async (tx) => {
    await tx.$executeRaw`
      DELETE FROM "employee_deadline_reminders" r USING "employee_deadlines" l
      WHERE r."deadlineId" = l."id" AND r."companyId" = l."companyId"
        AND l."employeeId" = ${e.id} AND l."companyId" = ${e.companyId} AND l."label" ~* ${RESIDENCE_PERMIT_LABEL_PATTERN}`
    const deadlines = await tx.$executeRaw`
      DELETE FROM "employee_deadlines"
      WHERE "employeeId" = ${e.id} AND "companyId" = ${e.companyId} AND "label" ~* ${RESIDENCE_PERMIT_LABEL_PATTERN}`
    const drafts = await tx.$executeRaw`
      UPDATE "hr_employee_drafts" SET "identityExpiry" = NULL, "documentNumberEnd" = NULL, "nationality" = NULL, "sourceSha256" = NULL
      WHERE "employeeId" = ${e.id} AND "companyId" = ${e.companyId}
        AND num_nonnulls("identityExpiry", "documentNumberEnd", "nationality", "sourceSha256") > 0`
    return { deadlines: n(deadlines), drafts: n(drafts) }
  })
  s.deadlinesDeleted += rest.deadlines
  s.draftsCleared += rest.drafts
}
