/**
 * PLAN-ACQ-005B — Repository draft extraction (Prisma isolé ici).
 * Persist atomique : TX courte = relecture hash + update versionné.
 */

import type { PrismaClient, WorksiteImportDraftStatus } from "@prisma/client"
import { Prisma } from "@prisma/client"
import type { TransactionalOwnershipFence } from "@/lib/acquisition/conversion/conversion-ownership-fence.port"
import { prisma } from "@/lib/prisma"
import { EXTRACTION_SCHEMA_VERSION } from "@/lib/acquisition/extraction/extraction-feature-flag"
import type {
  ExtractionCanonicalFields,
  ExtractionWarning,
} from "@/lib/acquisition/extraction/extraction.types"
import {
  computeAttachmentsOnlyFingerprint,
  hasExploitableMessageText,
  type ExtractionSourceKind,
} from "@/lib/acquisition/extraction/extraction-source-fingerprint"

export type DraftExtractionRow = {
  id: string
  companyId: string
  acquisitionMessageId: string
  status: WorksiteImportDraftStatus
  version: number
  extractionAttemptCount: number
  extractionStartedAt: Date | null
  extractionCompletedAt?: Date | null
  lastExtractionErrorAt?: Date | null
  lastExtractionErrorCode?: string | null
  contentHashAtExtraction: string | null
  extractionSchemaVersion: string | null
  detectionClassification: string | null
  detectionContentHash: string | null
  extractionRetryable: boolean | null
}

export type MessageContentLite = {
  normalizedText: string
  contentHash: string
}

export type MessageLite = {
  id: string
  subject: string | null
  receivedAt: Date
}

export type AttachmentMetaRow = {
  /** PLAN-ACQ-MULTIMODAL — optionnels (fakes historiques) ; utilisés pour l'empreinte. */
  id?: string
  sha256?: string | null
  filename: string
  mimeType: string
  category: string
  sizeBytes: number
  status: string
  storagePublicId: string | null
}

export type ClaimDraftInput = {
  companyId: string
  draftId: string
  expectedVersion: number
  allowedStatuses: WorksiteImportDraftStatus[]
  now: Date
  reclaimBefore: Date | null
  /** Dernière tentative IA automatique, imputée juste avant envoi. */
  deferAtCount?: number
}

export type PersistExtractionInput = {
  companyId: string
  draftId: string
  expectedVersion: number
  /** Hash figé au claim — vérifié atomiquement dans la TX. */
  expectedContentHash: string
  /**
   * PLAN-ACQ-MULTIMODAL — nature de l'empreinte. Défaut MESSAGE_CONTENT
   * (comportement historique strict). ATTACHMENTS_ONLY : l'empreinte est
   * recalculée dans la TX depuis les pièces STORED, et le contenu ne doit
   * toujours pas avoir de texte exploitable.
   */
  sourceKind?: ExtractionSourceKind
  status: "PENDING_REVIEW" | "FAILED" | "OBSOLETE"
  fields: ExtractionCanonicalFields
  confidenceData: Record<string, number>
  warningData: ExtractionWarning[]
  extractedData: Record<string, unknown>
  providerId: string
  model: string | null
  errorCode: string | null
  now: Date
  /** PLAN-ACQ-DETECTION-001 — null = ne pas toucher (succès) ; sinon persisté. */
  extractionRetryable?: boolean | null
}

export type PersistExtractionOutcome = "OK" | "STALE_CONTENT" | "STATE_CHANGED"

export type MarkFailedOutcome = "OK" | "STATE_CHANGED"

export class DraftExtractionRepository {
  constructor(private readonly db: PrismaClient = prisma) {}

  async findDraft(companyId: string, draftId: string): Promise<DraftExtractionRow | null> {
    if (!companyId || !draftId) return null
    const row = await this.db.worksiteImportDraft.findFirst({
      where: { id: draftId, companyId },
      select: {
        id: true,
        companyId: true,
        acquisitionMessageId: true,
        status: true,
        version: true,
        extractionAttemptCount: true,
        extractionStartedAt: true,
        extractionCompletedAt: true,
        lastExtractionErrorAt: true,
        lastExtractionErrorCode: true,
        contentHashAtExtraction: true,
        extractionSchemaVersion: true,
        detectionClassification: true,
        detectionContentHash: true,
        extractionRetryable: true,
      },
    })
    return row
  }

  async findContent(
    companyId: string,
    acquisitionMessageId: string
  ): Promise<MessageContentLite | null> {
    const row = await this.db.acquisitionMessageContent.findFirst({
      where: { companyId, acquisitionMessageId },
      select: { normalizedText: true, contentHash: true },
    })
    return row
  }

  async findMessage(companyId: string, messageId: string): Promise<MessageLite | null> {
    const row = await this.db.acquisitionMessage.findFirst({
      where: { id: messageId, companyId },
      select: { id: true, subject: true, receivedAt: true },
    })
    return row
  }

  async listAttachmentMetadata(
    companyId: string,
    acquisitionMessageId: string
  ): Promise<AttachmentMetaRow[]> {
    const rows = await this.db.acquisitionAttachment.findMany({
      where: { companyId, acquisitionMessageId },
      select: {
        id: true,
        sha256: true,
        filename: true,
        mimeType: true,
        category: true,
        sizeBytes: true,
        status: true,
        storagePublicId: true,
      },
      take: 50,
      orderBy: { createdAt: "asc" },
    })
    return rows.map((r) => ({
      id: r.id,
      sha256: r.sha256,
      filename: r.filename,
      mimeType: r.mimeType,
      category: r.category,
      sizeBytes: r.sizeBytes,
      status: r.status,
      storagePublicId: r.storagePublicId,
    }))
  }

  /** No provider/attachment read and no extraction attempt for a proven finished job. */
  async markObsoleteBeforeExtraction(input: {
    companyId: string; draftId: string; expectedVersion: number;
    expectedStatus: WorksiteImportDraftStatus; expectedContentHash: string;
    ownershipFence?: TransactionalOwnershipFence;
  }): Promise<boolean> {
    if (!["PENDING_EXTRACTION", "FAILED", "PENDING_REVIEW", "EXTRACTING"].includes(input.expectedStatus)) return false
    return this.db.$transaction(async tx => {
      if (input.ownershipFence && await input.ownershipFence.assertOwnedAndLock(tx) !== "OWNED") return false
      const updated = await tx.worksiteImportDraft.updateMany({
        where: {
          id: input.draftId, companyId: input.companyId,
          version: input.expectedVersion, status: input.expectedStatus,
          acquisitionMessage: { content: { is: { companyId: input.companyId, contentHash: input.expectedContentHash } } },
        },
        data: {
          status: "OBSOLETE", version: { increment: 1 },
          extractionStartedAt: null, extractionRetryable: false,
          lastExtractionErrorCode: null, lastExtractionErrorAt: null,
        },
      })
      return updated.count === 1
    })
  }

  /**
   * Réservation atomique EXTRACTING. Seule la dernière tentative IA automatique reste provisoire.
   * Inclut reclaim si EXTRACTING et extractionStartedAt < reclaimBefore.
   */
  async claimExtracting(input: ClaimDraftInput): Promise<DraftExtractionRow | null> {
    const statusFilter: Prisma.WorksiteImportDraftWhereInput = input.reclaimBefore
      ? {
          OR: [
            { status: { in: input.allowedStatuses } },
            {
              status: "EXTRACTING",
              extractionStartedAt: { lt: input.reclaimBefore },
            },
          ],
        }
      : { status: { in: input.allowedStatuses } }

    const updated = await this.db.worksiteImportDraft.updateMany({
      where: {
        id: input.draftId,
        companyId: input.companyId,
        version: input.expectedVersion,
        ...statusFilter,
        ...(input.deferAtCount != null && { extractionAttemptCount: input.deferAtCount }),
      },
      data: {
        status: "EXTRACTING",
        version: { increment: 1 },
        ...(input.deferAtCount == null && { extractionAttemptCount: { increment: 1 } }),
        extractionStartedAt: input.now,
        extractionCompletedAt: null,
        lastExtractionErrorCode: null,
        lastExtractionErrorAt: null,
        extractionRetryable: null,
      },
    })

    if (updated.count === 0) return null

    const claimed = await this.findDraft(input.companyId, input.draftId)
    return claimed?.version === input.expectedVersion + 1 && claimed.status === "EXTRACTING" ? claimed : null
  }

  /**
   * Persist atomique (TX courte, hors provider) :
   * 1) relire content hash tenant-scopé
   * 2) si diverge → FAILED STALE_CONTENT (si encore EXTRACTING+version) ou STATE_CHANGED
   * 3) sinon update draft avec prédicat id+companyId+EXTRACTING+version
   */
  async persistExtraction(input: PersistExtractionInput): Promise<PersistExtractionOutcome> {
    const fields = input.fields
    const startDate = fields.requestedStartDate
      ? new Date(`${fields.requestedStartDate}T00:00:00.000Z`)
      : null
    const endDate = fields.requestedEndDate
      ? new Date(`${fields.requestedEndDate}T00:00:00.000Z`)
      : null
    const clientConsultationDate = fields.clientConsultationDate
      ? new Date(`${fields.clientConsultationDate}T00:00:00.000Z`)
      : null

    return this.db.$transaction(async (tx) => {
      const draftLite = await tx.worksiteImportDraft.findFirst({
        where: { id: input.draftId, companyId: input.companyId },
        select: { acquisitionMessageId: true },
      })
      if (!draftLite) return "STATE_CHANGED" as const

      let sourceFresh: boolean
      if (input.sourceKind === "ATTACHMENTS_ONLY") {
        const contentNow = await tx.acquisitionMessageContent.findFirst({
          where: {
            companyId: input.companyId,
            acquisitionMessageId: draftLite.acquisitionMessageId,
          },
          select: { contentHash: true, normalizedText: true },
        })
        const attachmentsNow = await tx.acquisitionAttachment.findMany({
          where: {
            companyId: input.companyId,
            acquisitionMessageId: draftLite.acquisitionMessageId,
          },
          select: {
            id: true,
            filename: true,
            sha256: true,
            storagePublicId: true,
            sizeBytes: true,
            status: true,
          },
          take: 50,
          orderBy: { createdAt: "asc" },
        })
        // Un texte de mail apparu entre-temps rend l'extraction PJ-seules périmée.
        sourceFresh =
          !hasExploitableMessageText(contentNow) &&
          computeAttachmentsOnlyFingerprint({
            contentHash: contentNow?.contentHash ?? null,
            attachments: attachmentsNow,
          }) === input.expectedContentHash
      } else {
        const contentFresh = await tx.acquisitionMessageContent.findFirst({
          where: {
            companyId: input.companyId,
            acquisitionMessageId: draftLite.acquisitionMessageId,
          },
          select: { contentHash: true },
        })
        sourceFresh = Boolean(contentFresh && contentFresh.contentHash === input.expectedContentHash)
      }

      if (!sourceFresh) {
        const staleMark = await tx.worksiteImportDraft.updateMany({
          where: {
            id: input.draftId,
            companyId: input.companyId,
            version: input.expectedVersion,
            status: "EXTRACTING",
          },
          data: {
            status: "FAILED",
            version: { increment: 1 },
            extractionCompletedAt: input.now,
            lastExtractionErrorCode: "STALE_CONTENT",
            lastExtractionErrorAt: input.now,
            extractionRetryable: true,
            warningData: [] as unknown as Prisma.InputJsonValue,
          },
        })
        return staleMark.count === 1 ? ("STALE_CONTENT" as const) : ("STATE_CHANGED" as const)
      }

      const updated = await tx.worksiteImportDraft.updateMany({
        where: {
          id: input.draftId,
          companyId: input.companyId,
          version: input.expectedVersion,
          status: "EXTRACTING",
        },
        data: {
          status: input.status,
          version: { increment: 1 },
          proposedClientName: fields.clientName,
          proposedWorksiteName: fields.worksiteName,
          proposedAddress: fields.address,
          proposedPostalCode: fields.postalCode,
          proposedCity: fields.city,
          proposedContactName: fields.contactName,
          proposedContactEmail: fields.contactEmail,
          proposedContactPhone: fields.contactPhone,
          proposedStartDate: startDate,
          proposedEndDate: endDate,
          clientConsultationDate,
          proposedDescription: fields.description,
          extractedData: input.extractedData as Prisma.InputJsonValue,
          confidenceData: input.confidenceData as Prisma.InputJsonValue,
          warningData: input.warningData as unknown as Prisma.InputJsonValue,
          extractionCompletedAt: input.now,
          contentHashAtExtraction: input.expectedContentHash,
          extractionSchemaVersion: EXTRACTION_SCHEMA_VERSION,
          extractionProvider: input.providerId,
          extractionModel: input.model,
          lastExtractionErrorCode: input.errorCode,
          lastExtractionErrorAt: input.errorCode ? input.now : null,
          ...(input.errorCode
            ? {
                extractionRetryable:
                  input.extractionRetryable === undefined
                    ? false
                    : input.extractionRetryable,
              }
            : { extractionRetryable: null }),
        },
      })

      return updated.count === 1 ? ("OK" as const) : ("STATE_CHANGED" as const)
    })
  }

  /** Dernière tentative. Le même couple version/compteur ne peut être débité qu'une fois. */
  async consumeDeferredAttempt(previous: DraftExtractionRow, fence?: TransactionalOwnershipFence): Promise<boolean> {
    return this.db.$transaction(async tx => {
      if (fence && await fence.assertOwnedAndLock(tx) !== "OWNED") return false
      const changed = await tx.worksiteImportDraft.updateMany({
        where: {
          id: previous.id, companyId: previous.companyId, status: "EXTRACTING",
          version: previous.version + 1, extractionAttemptCount: previous.extractionAttemptCount,
          company: { settings: { isNot: { aiEnabled: false } } },
        },
        data: { version: { increment: 1 }, extractionAttemptCount: { increment: 1 } },
      })
      return changed.count === 1
    })
  }

  /** Aucun appel envoyé. Restituer la tentative sans écraser un changement concurrent. */
  async releaseUnsentAutoClaim(
    previous: DraftExtractionRow, fence?: TransactionalOwnershipFence, deferred = false,
  ): Promise<boolean> {
    if (!["FAILED", "PENDING_EXTRACTION", "EXTRACTING"].includes(previous.status)) return false
    return this.db.$transaction(async tx => {
      if (fence && await fence.assertOwnedAndLock(tx) !== "OWNED") return false
      const result = await tx.worksiteImportDraft.updateMany({
        where: {
          id: previous.id, companyId: previous.companyId, status: "EXTRACTING",
          version: previous.version + 1, extractionAttemptCount: previous.extractionAttemptCount + (deferred ? 0 : 1),
        },
        data: {
          // Un ancien traitement déjà expiré ne doit pas redevenir une extraction en cours.
          status: previous.status === "FAILED" ? "FAILED" : "PENDING_EXTRACTION",
          version: { increment: 1 }, extractionAttemptCount: previous.extractionAttemptCount,
          extractionStartedAt: previous.status === "EXTRACTING" ? null : previous.extractionStartedAt,
          extractionCompletedAt: previous.extractionCompletedAt ?? null,
          extractionRetryable: previous.extractionRetryable,
          lastExtractionErrorAt: previous.lastExtractionErrorAt ?? null,
          lastExtractionErrorCode: previous.lastExtractionErrorCode ?? null,
        },
      })
      return result.count === 1
    })
  }

  async markFailedWhileExtracting(input: {
    companyId: string
    draftId: string
    expectedVersion: number
    errorCode: string
    now: Date
    warnings?: ExtractionWarning[]
    extractionRetryable?: boolean
    /** Échec de préparation avant envoi. Compter une fois pour borner les reprises. */
    deferAtCount?: number
    /**
     * PLAN-ACQ-MULTIMODAL — clés fusionnées dans extractedData existant (issues de
     * lecture) SANS toucher aux champs proposés. Lecture + update dans une TX,
     * prédicat version + EXTRACTING.
     */
    extractedDataMerge?: Record<string, unknown>
  }): Promise<MarkFailedOutcome> {
    const baseData = {
      status: "FAILED" as const,
      ...(input.deferAtCount != null && { extractionAttemptCount: { increment: 1 } }),
      version: { increment: 1 },
      extractionCompletedAt: input.now,
      lastExtractionErrorCode: input.errorCode,
      lastExtractionErrorAt: input.now,
      extractionRetryable: input.extractionRetryable ?? false,
      warningData: (input.warnings ?? []) as unknown as Prisma.InputJsonValue,
    }
    const where = {
      id: input.draftId,
      companyId: input.companyId,
      version: input.expectedVersion,
      status: "EXTRACTING" as const,
      ...(input.deferAtCount != null && { extractionAttemptCount: input.deferAtCount }),
    }
    if (!input.extractedDataMerge) {
      const updated = await this.db.worksiteImportDraft.updateMany({ where, data: baseData })
      return updated.count === 1 ? "OK" : "STATE_CHANGED"
    }
    const merge = input.extractedDataMerge
    return this.db.$transaction(async (tx) => {
      const current = await tx.worksiteImportDraft.findFirst({
        where,
        select: { extractedData: true },
      })
      if (!current) return "STATE_CHANGED" as const
      const prev =
        current.extractedData && typeof current.extractedData === "object" && !Array.isArray(current.extractedData)
          ? (current.extractedData as Record<string, unknown>)
          : {}
      const updated = await tx.worksiteImportDraft.updateMany({
        where,
        data: { ...baseData, extractedData: { ...prev, ...merge } as Prisma.InputJsonValue },
      })
      return updated.count === 1 ? ("OK" as const) : ("STATE_CHANGED" as const)
    })
  }
}

export const draftExtractionRepository = new DraftExtractionRepository()
