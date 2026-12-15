/**
 * PLAN-ACQ-OPS-004-R1 — Sélection lecture seule des drafts éligibles.
 * Backoff / stale / content exprimés en PostgreSQL (pas d’overfetch + filtre mémoire).
 * Aucune mutation ; claim / attempts restent 005B.
 */

import type { PrismaClient, WorksiteImportDraftStatus } from "@prisma/client"
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"

export interface ExtractionCronCandidate {
  draftId: string
  companyId: string
  acquisitionMessageId: string
  status: WorksiteImportDraftStatus
  createdAt: Date
  extractionAttemptCount: number
  lastExtractionErrorAt: Date | null
  extractionStartedAt: Date | null
}

export interface ExtractionCronSelectionRepository {
  listCompanyIdsWithEligibleExtraction(input: {
    limit: number
    now: Date
    maxAttempts: number
    reclaimTtlMs: number
  }): Promise<string[]>
  listEligibleCandidatesForCompany(input: {
    companyId: string
    limit: number
    now: Date
    maxAttempts: number
    reclaimTtlMs: number
  }): Promise<ExtractionCronCandidate[]>
}

type EligibleDraftRow = {
  id: string
  companyId: string
  acquisitionMessageId: string
  status: WorksiteImportDraftStatus
  createdAt: Date
  extractionAttemptCount: number
  lastExtractionErrorAt: Date | null
  extractionStartedAt: Date | null
}

/**
 * Intervalle de backoff SPEC-R1 sur alias `d` :
 * attemptCount <= 0 → 0 min ; sinon min(15, 2^(attemptCount - 1)).
 */
const BACKOFF_INTERVAL_SQL = Prisma.sql`
  (
    CASE
      WHEN d."extractionAttemptCount" <= 0 THEN INTERVAL '0 minutes'
      ELSE LEAST(15::double precision, POWER(2::double precision, d."extractionAttemptCount" - 1))
           * INTERVAL '1 minute'
    END
  )
`

/**
 * PLAN-ACQ-DETECTION-001 — preuve Detection hash-bound + classification extractible.
 * NULL / NON_CONSULTATION / AMBIGUOUS / hash stale → exclus (fail-closed).
 */
const DETECTION_PROOF_SQL = Prisma.sql`
  d."detectionContentHash" IS NOT NULL
  AND d."detectionContentHash" = c."contentHash"
  AND d."detectionClassification" IN (
    CAST('CONSULTATION' AS "AcquisitionConsultationClassification"),
    CAST('CONSULTATION_UPDATE' AS "AcquisitionConsultationClassification"),
    CAST('CANCELLATION' AS "AcquisitionConsultationClassification")
  )
`

/**
 * Codes d'échec relancés automatiquement malgré `extractionRetryable = false`
 * (borné par `extractionAttemptCount < maxAttempts` + backoff).
 *
 * PROVIDER_INVALID_OUTPUT : la sortie du modèle n'est pas déterministe et le schéma
 * de validation évolue (incident 16/11/2026 : citations > 120 caractères rejetées,
 * corrigé depuis). Sans relance, la consultation restait bloquée jusqu'à une
 * action manuelle « Relancer l'extraction ».
 */
export const AUTO_RETRIED_EXTRACTION_ERROR_CODES = ["PROVIDER_INVALID_OUTPUT"] as const

/**
 * Miroir unitaire du prédicat FAILED selector (fail-closed sur NULL/false, sauf
 * codes relancés automatiquement). La sélection réelle reste en SQL.
 */
export function isFailedDraftRetrySelectable(input: {
  extractionRetryable: boolean | null | undefined
  lastExtractionErrorCode?: string | null
}): boolean {
  if (input.extractionRetryable === true) return true
  return (AUTO_RETRIED_EXTRACTION_ERROR_CODES as readonly string[]).includes(
    input.lastExtractionErrorCode ?? ""
  )
}

// Les dates Prisma de ces deux colonnes sont des TIMESTAMP(3) UTC sans fuseau.
// Convertir la borne, jamais la colonne, pour rendre le résultat indépendant du fuseau SQL.
function utcBound(value: Date): Prisma.Sql {
  return Prisma.sql`(${value.toISOString()}::timestamptz AT TIME ZONE 'UTC')`
}

function eligibleWhereSql(input: {
  now: Date
  maxAttempts: number
  reclaimBefore: Date
  companyId?: string
}): Prisma.Sql {
  const companyClause =
    input.companyId != null && input.companyId !== ""
      ? Prisma.sql`AND d."companyId" = ${input.companyId}`
      : Prisma.empty

  return Prisma.sql`
    d."extractionAttemptCount" < ${input.maxAttempts}
    ${companyClause}
    AND c."normalizedText" <> ''
    AND ${DETECTION_PROOF_SQL}
    -- Une société peut désactiver l'IA entre la liste des sociétés et celle des brouillons.
    AND NOT EXISTS (
      SELECT 1 FROM "company_settings" cs
      WHERE cs."companyId" = d."companyId" AND cs."aiEnabled" = false
    )
    AND NOT EXISTS (
      SELECT 1
      FROM "acquisition_attachments" a
      WHERE a."companyId" = d."companyId"
        AND a."acquisitionMessageId" = d."acquisitionMessageId"
        AND a."category" = CAST('PLAN' AS "AcquisitionAttachmentCategory")
        AND (
          LOWER(a."mimeType") = 'application/pdf'
          OR LOWER(a."filename") LIKE '%.pdf'
        )
        AND (
          a."status" <> CAST('STORED' AS "AcquisitionAttachmentStatus")
          OR a."storagePublicId" IS NULL
          OR BTRIM(a."storagePublicId") = ''
        )
    )
    AND (
      d."status" = CAST('PENDING_EXTRACTION' AS "WorksiteImportDraftStatus")
      OR (
        d."status" = CAST('FAILED' AS "WorksiteImportDraftStatus")
        AND (
          d."extractionRetryable" = true
          OR d."lastExtractionErrorCode" IN (${Prisma.join([...AUTO_RETRIED_EXTRACTION_ERROR_CODES])})
        )
        AND d."lastExtractionErrorAt" IS NOT NULL
        AND d."lastExtractionErrorAt" + ${BACKOFF_INTERVAL_SQL} <= ${utcBound(input.now)}
      )
      OR (
        d."status" = CAST('EXTRACTING' AS "WorksiteImportDraftStatus")
        AND d."extractionStartedAt" IS NOT NULL
        AND d."extractionStartedAt" < ${utcBound(input.reclaimBefore)}
      )
    )
  `
}

export class AcquisitionExtractionCronSelectionRepository
  implements ExtractionCronSelectionRepository
{
  constructor(private readonly db: PrismaClient = prisma) {}

  /**
   * Companies ayant au moins un candidat réellement éligible (backoff/stale en SQL).
   * Ordre déterministe companyId ASC — pas d’overfetch mémoire.
   */
  async listCompanyIdsWithEligibleExtraction(input: {
    limit: number
    now: Date
    maxAttempts: number
    reclaimTtlMs: number
  }): Promise<string[]> {
    const limit = Math.max(1, Math.floor(input.limit))
    const reclaimBefore = new Date(input.now.getTime() - input.reclaimTtlMs)

    const rows = await this.db.$queryRaw<Array<{ companyId: string }>>`
      SELECT d."companyId" AS "companyId"
      FROM "worksite_import_drafts" d
      INNER JOIN "acquisition_message_contents" c
        ON c."acquisitionMessageId" = d."acquisitionMessageId"
       AND c."companyId" = d."companyId"
      WHERE ${eligibleWhereSql({
        now: input.now,
        maxAttempts: input.maxAttempts,
        reclaimBefore,
      })}
      GROUP BY d."companyId"
      ORDER BY d."companyId" ASC
      LIMIT ${limit}
    `
    return rows.map((r) => r.companyId)
  }

  /**
   * Candidats réellement éligibles pour un tenant — LIMIT appliqué après prédicat SQL.
   * FIFO : createdAt ASC, id ASC.
   */
  async listEligibleCandidatesForCompany(input: {
    companyId: string
    limit: number
    now: Date
    maxAttempts: number
    reclaimTtlMs: number
  }): Promise<ExtractionCronCandidate[]> {
    if (!input.companyId) return []
    const limit = Math.max(1, Math.floor(input.limit))
    const reclaimBefore = new Date(input.now.getTime() - input.reclaimTtlMs)

    const drafts = await this.db.$queryRaw<EligibleDraftRow[]>`
      SELECT
        d."id",
        d."companyId",
        d."acquisitionMessageId",
        d."status",
        d."createdAt",
        d."extractionAttemptCount",
        d."lastExtractionErrorAt",
        d."extractionStartedAt"
      FROM "worksite_import_drafts" d
      INNER JOIN "acquisition_message_contents" c
        ON c."acquisitionMessageId" = d."acquisitionMessageId"
       AND c."companyId" = d."companyId"
      WHERE ${eligibleWhereSql({
        now: input.now,
        maxAttempts: input.maxAttempts,
        reclaimBefore,
        companyId: input.companyId,
      })}
      ORDER BY d."createdAt" ASC, d."id" ASC
      LIMIT ${limit}
    `

    return drafts.map((d) => ({
      draftId: d.id,
      companyId: d.companyId,
      acquisitionMessageId: d.acquisitionMessageId,
      status: d.status,
      createdAt: d.createdAt,
      extractionAttemptCount: d.extractionAttemptCount,
      lastExtractionErrorAt: d.lastExtractionErrorAt,
      extractionStartedAt: d.extractionStartedAt,
    }))
  }
}

export const acquisitionExtractionCronSelectionRepository =
  new AcquisitionExtractionCronSelectionRepository()
