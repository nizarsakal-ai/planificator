/**
 * PLAN-ACQ-005B-2 — ExtractionService : unique autorité métier (R1).
 * Provider résolu AVANT claim. Persist atomique hash+version.
 */

import type { Role } from "@prisma/client"
import { isAcquisitionEnabled } from "@/lib/acquisition/acquisition-feature-flag"
import {
  contentHashPrefix,
  isAcquisitionContentFetchEnabled,
} from "@/lib/acquisition/content/content-fetch-feature-flag"
import {
  EXTRACTION_SCHEMA_VERSION,
  getExtractionMaxAttempts,
  getExtractionReclaimTtlMs,
  getExtractionTimeoutMs,
  isAcquisitionExtractionEnabled,
  isAcquisitionExtractionAttachmentsEnabled,
  isAcquisitionExtractionMultimodalEnabled,
} from "@/lib/acquisition/extraction/extraction-feature-flag"
import { isExtractionRetryDue } from "./extraction-cron-feature-flag"
import { isFailedDraftRetrySelectable } from "./extraction-cron.selection.repository"
import { isExtractionProviderError } from "@/lib/acquisition/extraction/extraction-provider.errors"
import type { ExtractionProviderPort } from "@/lib/acquisition/extraction/extraction-provider.port"
import { resolveExtractionProvider } from "@/lib/acquisition/extraction/extraction-provider.factory"
import { getExtractionProviderId } from "@/lib/acquisition/extraction/extraction-feature-flag"
import { checkAiAccess as defaultCheckAiAccess, type AiAccess } from "@/lib/ai/ai-access"
import { prisma } from "@/lib/prisma"
import { preExtractionWorkPeriod } from "@/lib/acquisition/policy/pre-extraction-work-period"
import { classifyWorkPeriod } from "@/lib/acquisition/policy/work-period-classification"
import { evidenceQuoteInHaystack } from "@/lib/acquisition/extraction/anthropic-extraction.prompt"
import {
  DraftExtractionRepository,
  draftExtractionRepository,
} from "@/lib/acquisition/extraction/extraction.repository"
import {
  buildExtractedDataPayload,
  evaluateExtractionGate,
  normalizeProviderResult,
  applyDeterministicPostEnrichment,
} from "@/lib/acquisition/extraction/extraction-normalize"
import { appendAttachmentTextToBody } from "@/lib/acquisition/extraction/attachment-text-excerpts"
import {
  isPotentiallyReadableAttachment,
  planAttachmentLoads,
  readAttachmentsForExtraction,
  type AttachmentReadOutcome,
  type AttachmentReadingOptions,
} from "@/lib/acquisition/extraction/attachment-reading"
import {
  computeAttachmentsOnlyFingerprint,
  hasExploitableMessageText,
  type ExtractionSourceKind,
} from "@/lib/acquisition/extraction/extraction-source-fingerprint"
import {
  defaultAttachmentBytesLoader,
  type AttachmentBytesLoader,
} from "@/lib/acquisition/extraction/attachment-bytes-loader"
import {
  catalogWarning,
  extractionCanonicalFieldsSchema,
} from "@/lib/acquisition/extraction/extraction.schema"
import type {
  ExtractDraftResult,
  ExtractionErrorCode,
  RunDraftExtractionInput,
} from "@/lib/acquisition/extraction/extraction.types"
import {
  isAutoDecisionLeaseLoss,
  maybeRunAutoDecisionAfterExtraction,
} from "@/lib/acquisition/policy/auto-decision.service"
import type { TransactionalOwnershipFence } from "@/lib/acquisition/conversion/conversion-ownership-fence.port"
import type { OrchestratorAutoCapability } from "@/lib/acquisition/orchestrator/acquisition-orchestrator-workers"
import {
  resolveOrchestratorAutoOwnership,
  resolveOrchestratorAutoTransactionalFence,
} from "@/lib/acquisition/orchestrator/acquisition-orchestrator-workers"
import {
  isExtractionAuthorizedDetectionClassification,
} from "@/lib/acquisition/capabilities/consultation-detection.policy"
import type { ConsultationClassification } from "@/lib/acquisition/capabilities/consultation-capability.types"

const LOG_PREFIX = "[acquisition-extraction]"
const ALLOWED_ROLES = new Set<Role>(["ADMIN", "SUPER_ADMIN"])

export interface ExtractionServiceDeps {
  repository?: DraftExtractionRepository
  provider?: ExtractionProviderPort
  /** Override timeout (tests). Prod : getExtractionTimeoutMs(). */
  timeoutMs?: number
  /** Charge bytes PDF STORED — injectable (tests). */
  loadAttachmentBytes?: AttachmentBytesLoader
  log?: (event: string, payload?: Record<string, unknown>) => void
  /**
   * Hook post-persist. Ignoré hors ORCHESTRATOR_AUTO + ownership valide.
   * LOT-3G-R1 — reçoit le fence authentique résolu depuis la capability WeakMap.
   */
  runAutoDecisionAfterExtraction?: (input: {
    companyId: string
    draftId: string
    transactionalOwnershipFence?: TransactionalOwnershipFence
  }) => Promise<unknown>
  /**
   * PLAN-ACQ-AGENTS-LOT-3C — snapshot run orchestrateur.
   * true ⇒ interdit le hook legacy (XOR avec steps post-extraction).
   * Default false = comportement historique.
   */
  postExtractionStepsEnabled?: boolean
  /**
   * PLAN-ACQ-MULTIMODAL — échéance absolue (ms epoch) propagée par l'appelant
   * (Server Action). Lecture des PJ + provider bornés ; au-delà le brouillon est
   * libéré en FAILED retryable (jamais EXTRACTING orphelin).
   */
  deadlineAt?: number
  /**
   * Accès à l'IA (interrupteur de la société + accord de l'utilisateur), vérifié avant tout
   * envoi au service d'IA. Injectable (tests). Défaut : `checkAiAccess(prisma, …)`.
   */
  checkAiAccess?: (input: { companyId: string; userId: string | null }) => Promise<AiAccess>
}

function defaultLog(event: string, payload?: Record<string, unknown>): void {
  if (payload) console.log(`${LOG_PREFIX} ${event}`, payload)
  else console.log(`${LOG_PREFIX} ${event}`)
}

function fail(
  outcome: Extract<ExtractDraftResult, { ok: false }>["outcome"],
  code: ExtractionErrorCode,
  message: string,
  extra?: Partial<Extract<ExtractDraftResult, { ok: false }>>
): ExtractDraftResult {
  return { ok: false, outcome, code, message, ...extra }
}

/**
 * PLAN-ACQ-MULTIMODAL — Vision active seulement en relance MANUELLE (UI_MANUAL),
 * flag ON ET provider capable (Anthropic). Jamais en UNIT_CRON / ORCHESTRATOR_AUTO :
 * une valeur lue en vision ne doit jamais alimenter une décision AUTO.
 * Lecture PJ étendue (.xlsx) : flag ACQUISITION_EXTRACTION_ATTACHMENTS_ENABLED.
 */
function resolveVisionOptions(
  provider: ExtractionProviderPort,
  ctx: ExtractionExecutionContext
): AttachmentReadingOptions {
  const xlsxEnabled = isAcquisitionExtractionAttachmentsEnabled()
  if (isAutoExtractionContext(ctx)) {
    return { vision: { enabled: false, reason: "AUTO_CONTEXT" }, xlsxEnabled }
  }
  if (!isAcquisitionExtractionMultimodalEnabled()) {
    return { vision: { enabled: false, reason: "FLAG_OFF" }, xlsxEnabled }
  }
  if (provider.supportsVisualInputs !== true) {
    return { vision: { enabled: false, reason: "PROVIDER_NOT_VISION" }, xlsxEnabled }
  }
  return { vision: { enabled: true }, xlsxEnabled }
}

/** Avertissements catalogue dérivés des issues de lecture (sans texte de fichier). */
function readOutcomeWarnings(outcomes: AttachmentReadOutcome[]) {
  const warnings = []
  for (const o of outcomes) {
    if (o.outcome === "IGNORED_HEIC") {
      warnings.push(
        catalogWarning("ATTACHMENT_HEIC_UNSUPPORTED", { field: o.filename.slice(0, 64), source: "SERVICE" })
      )
    } else if (
      o.outcome === "IGNORED_TOO_LARGE" ||
      o.outcome === "FAILED" ||
      // Désactivation attendue (flag OFF / contexte AUTO) : pas d'avertissement bruyant.
      (o.outcome === "IGNORED_VISION_DISABLED" && o.reason === "PROVIDER_NOT_VISION")
    ) {
      warnings.push(
        catalogWarning("ATTACHMENT_NOT_READ", { field: o.filename.slice(0, 64), source: "SERVICE" })
      )
    }
  }
  return warnings
}

function resolveProvider(override?: ExtractionProviderPort): ExtractionProviderPort | null {
  if (override) return override
  return resolveExtractionProvider()
}

/** Marge minimale pour un appel provider utile avant l'échéance globale. */
const MIN_PROVIDER_BUDGET_MS = 2_000

function deadlineError(): Error {
  // Même traitement que le timeout provider : FAILED retryable, brouillon libéré.
  return Object.assign(new Error("PROVIDER_TIMEOUT"), { code: "PROVIDER_TIMEOUT" })
}

function assertBeforeDeadline(deadlineAt: number): void {
  if (Date.now() >= deadlineAt) throw deadlineError()
}

/** Champs AUTO-sensibles : leur provenance doit être citée dans le mail. */
const AUTO_SENSITIVE_FIELDS = [
  "worksiteName",
  "clientName",
  "clientEmail",
  "contactEmail",
  "address",
  "postalCode",
  "city",
  "requestedStartDate",
  "requestedEndDate",
  "consultationReference",
] as const

/**
 * P0 — Champ issu d'une pièce jointe : evidence ATTACHMENT_*, sans evidence, ou
 * citation absente du texte du MAIL (sujet + corps d'origine, hors extraits PJ).
 * Ne s'applique que si des pièces ont réellement contribué (texte ou vision).
 */
function attachmentDerivedFieldWarnings(input: {
  fields: Record<string, unknown>
  evidenceData: Record<string, { source: string; quote?: string }>
  mailHaystack: string
}) {
  const out = []
  for (const key of AUTO_SENSITIVE_FIELDS) {
    const value = input.fields[key]
    if (value == null || value === "") continue
    const ev = input.evidenceData[key]
    const derived =
      !ev ||
      ev.source === "ATTACHMENT_VISUAL" ||
      ev.source === "ATTACHMENT_TEXT" ||
      !ev.quote ||
      !evidenceQuoteInHaystack(input.mailHaystack, ev.quote)
    if (derived) out.push(catalogWarning("ATTACHMENT_DERIVED_FIELD", { field: key, source: "SERVICE" }))
  }
  return out
}

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => {
          reject(Object.assign(new Error("PROVIDER_TIMEOUT"), { code: "PROVIDER_TIMEOUT" }))
        }, ms)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

function mapPersistOutcome(
  outcome: "OK" | "STALE_CONTENT" | "STATE_CHANGED",
  draftId: string
): Extract<ExtractDraftResult, { ok: false }> | null {
  if (outcome === "OK") return null
  if (outcome === "STALE_CONTENT") {
    return fail("STALE_CONTENT", "STALE_CONTENT", "Contenu modifié pendant l'extraction", {
      draftId,
    }) as Extract<ExtractDraftResult, { ok: false }>
  }
  return fail("STATE_CHANGED", "EXTRACTION_STATE_CHANGED", "État draft modifié par un autre worker", {
    draftId,
  }) as Extract<ExtractDraftResult, { ok: false }>
}

type ExtractionExecutionContext =
  | { readonly kind: "UI_MANUAL" }
  | { readonly kind: "UNIT_CRON" }
  | {
      readonly kind: "ORCHESTRATOR_AUTO"
      readonly capability: OrchestratorAutoCapability
    }

const UI_MANUAL_EXTRACTION_CONTEXT = { kind: "UI_MANUAL" } as const
const UNIT_CRON_EXTRACTION_CONTEXT = { kind: "UNIT_CRON" } as const

type RunDraftExtractionCoreInput = {
  companyId: string
  draftId: string
  force?: boolean
  now?: () => Date
  executionContext: ExtractionExecutionContext
}

function isOrchestratorAutoContext(
  ctx: ExtractionExecutionContext
): ctx is Extract<ExtractionExecutionContext, { kind: "ORCHESTRATOR_AUTO" }> {
  return ctx.kind === "ORCHESTRATOR_AUTO"
}

function isAutoExtractionContext(ctx: ExtractionExecutionContext): boolean {
  return ctx.kind === "UNIT_CRON" || ctx.kind === "ORCHESTRATOR_AUTO"
}

function hasValidDetectionProofForAutoExtraction(input: {
  detectionClassification: string | null | undefined
  detectionContentHash: string | null | undefined
  currentContentHash: string
}): boolean {
  if (!input.detectionContentHash) return false
  if (input.detectionContentHash !== input.currentContentHash) return false
  return isExtractionAuthorizedDetectionClassification(
    input.detectionClassification as ConsultationClassification | null
  )
}

/**
 * PLAN-ACQ-DETECTION-001 / R7 — matrice retry persistée + runtime alignés.
 * null historique = fail-closed (jamais sélectionné AUTO).
 *
 * ExtractionProviderError : préserver error.retryable, sauf codes métier
 * explicitement forcés non-retryable (PROVIDER_INVALID_OUTPUT, …).
 * PROVIDER_TIMEOUT n’est jamais forcé à true.
 */
export function resolveExtractionRetryableForError(
  code: ExtractionErrorCode,
  providerRetryable?: boolean
): boolean {
  switch (code) {
    case "STALE_CONTENT":
      return true
    // Métier / config : toujours terminal pour le contenu courant.
    case "PROVIDER_INVALID_OUTPUT":
    case "PROVIDER_DISABLED":
    case "PROVIDER_NOT_CONFIGURED":
    case "CONTENT_INSUFFICIENT":
    case "EMPTY_EXTRACTION":
    case "DATE_RANGE_INVALID":
    case "DETECTION_REQUIRED":
    case "DETECTION_NOT_AUTHORIZED":
    case "ZOD_VALIDATION_FAILED":
    case "CONTENT_MISSING":
      return false
    // Erreurs provider : vérité exacte du flag retryable (true ou false).
    case "PROVIDER_TIMEOUT":
    case "PROVIDER_UNAVAILABLE":
    case "PROVIDER_INTERNAL_ERROR":
    case "PROVIDER_INPUT_TOO_LARGE":
      return providerRetryable === true
    default:
      return false
  }
}

async function ensureOrchestratorOwned(
  ctx: ExtractionExecutionContext
): Promise<boolean> {
  if (!isOrchestratorAutoContext(ctx)) return true
  try {
    return (await resolveOrchestratorAutoOwnership(ctx.capability)) === "OWNED"
  } catch {
    return false
  }
}

function failLeaseStolen(
  draftId?: string,
  extra?: Partial<Extract<ExtractDraftResult, { ok: false }>>
): ExtractDraftResult {
  return fail("LEASE_STOLEN", "LEASE_STOLEN", "Lease orchestrateur perdue", {
    draftId,
    ...extra,
  })
}

/**
 * LOT-3G-R1 — Invocation du hook AUTO legacy après persist extraction.
 * Fence absent ⇒ LEASE_STOLEN. Perte de lease dans le hook ⇒ LEASE_STOLEN.
 * Autres erreurs hook ⇒ log + COMPLETED (contrat historique).
 */
export async function executeLegacyAutoDecisionAfterExtractionPersist(input: {
  companyId: string
  draftId: string
  transactionalOwnershipFence: TransactionalOwnershipFence | undefined
  runAutoDecisionAfterExtraction?: (input: {
    companyId: string
    draftId: string
    transactionalOwnershipFence?: TransactionalOwnershipFence
  }) => Promise<unknown>
  log?: (event: string, payload?: Record<string, unknown>) => void
}): Promise<"COMPLETED" | "LEASE_STOLEN"> {
  const log = input.log ?? defaultLog
  const fence = input.transactionalOwnershipFence
  if (!fence) {
    log("AUTO_DECISION_SKIPPED_LEASE_STOLEN", {
      draftId: input.draftId,
      reason: "NO_TRANSACTIONAL_FENCE",
    })
    return "LEASE_STOLEN"
  }
  try {
    const runAuto =
      input.runAutoDecisionAfterExtraction ?? maybeRunAutoDecisionAfterExtraction
    await runAuto({
      companyId: input.companyId,
      draftId: input.draftId,
      transactionalOwnershipFence: fence,
    })
    return "COMPLETED"
  } catch (autoErr) {
    if (isAutoDecisionLeaseLoss(autoErr)) {
      log("AUTO_DECISION_LEASE_STOLEN", { draftId: input.draftId })
      return "LEASE_STOLEN"
    }
    log("AUTO_DECISION_HOOK_FAILED", {
      draftId: input.draftId,
      message: autoErr instanceof Error ? autoErr.message : "unknown",
    })
    return "COMPLETED"
  }
}

/**
 * Cœur métier 005B — sans AuthZ Role.
 * Non exporté : UI / UNIT_CRON / ORCHESTRATOR_AUTO uniquement via wrappers.
 */
async function runDraftExtractionCore(
  input: RunDraftExtractionCoreInput,
  deps: ExtractionServiceDeps = {}
): Promise<ExtractDraftResult> {
  const repository = deps.repository ?? draftExtractionRepository
  const log = deps.log ?? defaultLog
  const nowFn = input.now ?? (() => new Date())
  const now = nowFn()
  const deadlineAt = deps.deadlineAt ?? Number.POSITIVE_INFINITY
  const executionContext = input.executionContext

  if (!isAcquisitionEnabled()) {
    return fail("DISABLED", "ACQUISITION_DISABLED", "Acquisition désactivée")
  }
  if (!isAcquisitionContentFetchEnabled()) {
    return fail("DISABLED", "CONTENT_FETCH_DISABLED", "Fetch contenu désactivé")
  }
  if (!isAcquisitionExtractionEnabled()) {
    return fail("DISABLED", "EXTRACTION_DISABLED", "Extraction désactivée")
  }

  const companyId = input.companyId
  const draft = await repository.findDraft(companyId, input.draftId)
  if (!draft) {
    return fail("NOT_FOUND", "DRAFT_NOT_FOUND", "Brouillon introuvable")
  }

  const maxAttempts = getExtractionMaxAttempts()
  const reclaimTtl = getExtractionReclaimTtlMs()
  const reclaimBefore = new Date(now.getTime() - reclaimTtl)

  if (
    draft.status === "PENDING_REVIEW" &&
    !input.force &&
    draft.contentHashAtExtraction &&
    draft.extractionSchemaVersion === EXTRACTION_SCHEMA_VERSION
  ) {
    const content = await repository.findContent(companyId, draft.acquisitionMessageId)
    if (content && content.contentHash === draft.contentHashAtExtraction) {
      log("ALREADY_EXTRACTED", {
        draftId: draft.id,
        hashPrefix: contentHashPrefix(content.contentHash),
      })
      return {
        ok: true,
        outcome: "ALREADY_EXTRACTED",
        draftId: draft.id,
        status: "PENDING_REVIEW",
        contentHashAtExtraction: draft.contentHashAtExtraction,
        warningCount: 0,
      }
    }
  }

  if (draft.status === "EXTRACTING") {
    const started = draft.extractionStartedAt
    if (started && started >= reclaimBefore) {
      return fail("IN_PROGRESS", "EXTRACTION_IN_PROGRESS", "Extraction en cours", {
        draftId: draft.id,
        status: draft.status,
      })
    }
  }

  const force = Boolean(input.force)
  const reclaimableExtracting =
    draft.status === "EXTRACTING" &&
    draft.extractionStartedAt !== null &&
    draft.extractionStartedAt < reclaimBefore

  const allowed =
    draft.status === "PENDING_EXTRACTION" ||
    draft.status === "FAILED" ||
    (force && draft.status === "PENDING_REVIEW") ||
    reclaimableExtracting

  if (!allowed) {
    return fail(
      "FAILED",
      "EXTRACTION_INVALID_STATUS",
      `Statut non extractible: ${draft.status}`,
      { draftId: draft.id, status: draft.status }
    )
  }

  // La liste peut dater d'avant un échec concurrent. Refuser avant toute nouvelle tentative.
  const automatic = isAutoExtractionContext(executionContext)
  if (automatic && draft.status === "FAILED" && (
    !isFailedDraftRetrySelectable(draft) ||
    !isExtractionRetryDue({ status: draft.status, lastExtractionErrorAt: draft.lastExtractionErrorAt ?? null,
      extractionAttemptCount: draft.extractionAttemptCount, now })
  )) {
    return fail("STATE_CHANGED", "EXTRACTION_STATE_CHANGED", "Brouillon non éligible à la reprise", { draftId: draft.id })
  }

  const content = await repository.findContent(companyId, draft.acquisitionMessageId)
  const message = await repository.findMessage(companyId, draft.acquisitionMessageId)
  const period = preExtractionWorkPeriod(message?.subject ?? null, content?.normalizedText ?? "", now)
  if (period.kind === "OBSOLETE" && content) {
    if (!(await ensureOrchestratorOwned(executionContext))) return failLeaseStolen(draft.id)
    const marked = await repository.markObsoleteBeforeExtraction({
      companyId, draftId: draft.id, expectedVersion: draft.version,
      expectedStatus: draft.status, expectedContentHash: content.contentHash,
      ownershipFence: isOrchestratorAutoContext(executionContext) ? resolveOrchestratorAutoTransactionalFence(executionContext.capability) : undefined,
    })
    if (!marked) {
      if (!(await ensureOrchestratorOwned(executionContext))) return failLeaseStolen(draft.id)
      return fail("STATE_CHANGED", "EXTRACTION_STATE_CHANGED", "Consultation modifiée pendant le contrôle des dates", { draftId: draft.id })
    }
    log("EXTRACTION_SKIPPED_OBSOLETE", { draftId: draft.id })
    return { ok: true, outcome: "SKIPPED_OBSOLETE", draftId: draft.id, status: "OBSOLETE", warningCount: 0 }
  }

  if (draft.extractionAttemptCount >= maxAttempts && !force) {
    return fail("MAX_ATTEMPTS_REACHED", "EXTRACTION_MAX_ATTEMPTS", "Nombre max de tentatives atteint", {
      draftId: draft.id,
      attemptCount: draft.extractionAttemptCount,
      maxAttempts,
    })
  }

  // Provider résolu AVANT claim (I2) — anthropic absent n'incrémente pas attemptCount.
  const provider = resolveProvider(deps.provider)
  if (!provider) {
    return fail(
      "FAILED",
      "PROVIDER_NOT_CONFIGURED",
      "Provider extraction non configuré (005B-3)",
    )
  }

  const visionOptions = resolveVisionOptions(provider, executionContext)
  const visionEnabled = visionOptions.vision.enabled
  const xlsxEnabled = visionOptions.xlsxEnabled === true

  // PLAN-ACQ-MULTIMODAL — barrière 005A.
  // AUTO (UNIT_CRON / ORCHESTRATOR_AUTO) : inchangé, texte de mail obligatoire
  // (la preuve Detection porte sur le contentHash du texte).
  // MANUEL (relance humaine) : texte absent toléré si au moins une PJ lisible ;
  // l'empreinte source devient alors celle des pièces (préfixe att1:, jamais
  // égale à un contentHash ⇒ aucune décision AUTO possible en aval).
  let sourceKind: ExtractionSourceKind = "MESSAGE_CONTENT"
  let sourceHash: string
  let attachments: Awaited<ReturnType<typeof repository.listAttachmentMetadata>> | null = null
  if (hasExploitableMessageText(content)) {
    sourceHash = content!.contentHash
  } else {
    // Flag lecture PJ étendue OFF ⇒ barrière 005A historique stricte.
    if (isAutoExtractionContext(executionContext) || !xlsxEnabled) {
      return fail("CONTENT_MISSING", "CONTENT_MISSING", "Contenu message absent (005A)", {
        draftId: draft.id,
      })
    }
    attachments = await repository.listAttachmentMetadata(companyId, draft.acquisitionMessageId)
    const readable = attachments.filter((a) =>
      isPotentiallyReadableAttachment(a, { visionEnabled, xlsxEnabled })
    )
    if (readable.length === 0) {
      return fail(
        "CONTENT_MISSING",
        "CONTENT_MISSING",
        "Contenu message absent et aucune pièce jointe lisible (005A)",
        { draftId: draft.id }
      )
    }
    sourceKind = "ATTACHMENTS_ONLY"
    sourceHash = computeAttachmentsOnlyFingerprint({
      contentHash: content?.contentHash ?? null,
      attachments,
    })
    log("EXTRACTION_ATTACHMENTS_ONLY", {
      draftId: draft.id,
      readableCount: readable.length,
      hashPrefix: contentHashPrefix(sourceHash),
    })
  }

  // PLAN-ACQ-DETECTION-001 — défense en profondeur AUTO (avant claim).
  // (AUTO n'atteint ce point qu'avec sourceKind MESSAGE_CONTENT.)
  if (isAutoExtractionContext(executionContext)) {
    if (
      !hasValidDetectionProofForAutoExtraction({
        detectionClassification: draft.detectionClassification,
        detectionContentHash: draft.detectionContentHash,
        currentContentHash: sourceHash,
      })
    ) {
      log("EXTRACTION_BLOCKED_DETECTION", {
        draftId: draft.id,
        hashPrefix: contentHashPrefix(sourceHash),
        detectionClassification: draft.detectionClassification,
      })
      return fail(
        "FAILED",
        draft.detectionClassification == null || draft.detectionContentHash == null
          ? "DETECTION_REQUIRED"
          : "DETECTION_NOT_AUTHORIZED",
        "Preuve Detection absente ou non autorisée pour extraction AUTO",
        { draftId: draft.id }
      )
    }
  }

  if (!attachments) {
    attachments = await repository.listAttachmentMetadata(companyId, draft.acquisitionMessageId)
  }

  if (isAutoExtractionContext(executionContext)) {
    const pendingRequiredPlan = attachments.find((att) => {
      const isPdf =
        (att.mimeType || "").toLowerCase() === "application/pdf" ||
        att.filename.toLowerCase().endsWith(".pdf")

      return (
        att.category === "PLAN" &&
        isPdf &&
        (att.status !== "STORED" || !att.storagePublicId?.trim())
      )
    })

    if (pendingRequiredPlan) {
      log("EXTRACTION_BLOCKED_ATTACHMENT_NOT_READY", {
        draftId: draft.id,
        filename: pendingRequiredPlan.filename,
        status: pendingRequiredPlan.status,
      })
      return fail(
        "FAILED",
        "ATTACHMENT_NOT_READY",
        "Pièce PLAN requise non disponible pour extraction AUTO",
        { draftId: draft.id }
      )
    }
  }

  // Le traitement peut démarrer longtemps après la sélection. Aucun contrôle distant
  // pour le fournisseur déterministe. Une lecture impossible ne vaut jamais autorisation.
  const checkAuto = automatic && getExtractionProviderId() !== "deterministic"
    ? async () => {
        const args = { companyId, userId: null }
        try {
          const access = await (deps.checkAiAccess ? deps.checkAiAccess(args) : defaultCheckAiAccess(prisma, args))
          return access.ok ? null : fail("DISABLED", access.code, access.message, { draftId: draft.id })
        } catch {
          return fail("FAILED", "INTERNAL_ERROR", "Vérification de l'accès IA indisponible", { draftId: draft.id })
        }
      }
    : null
  if (checkAuto) {
    const refused = await checkAuto()
    if (refused) return refused
  }

  if (!(await ensureOrchestratorOwned(executionContext))) {
    log("EXTRACTION_LEASE_STOLEN_BEFORE_CLAIM", { draftId: draft.id })
    return failLeaseStolen(draft.id)
  }

  // Si la restitution tombe en panne après un refus, la réservation expire normalement.
  // Le plafond ne doit pas interdire la reprise d'un appel qui n'a jamais été envoyé.
  const deferLast = checkAuto !== null && draft.extractionAttemptCount === maxAttempts - 1
  const claimed = await repository.claimExtracting({
    companyId,
    draftId: draft.id,
    expectedVersion: draft.version,
    allowedStatuses: force
      ? ["PENDING_EXTRACTION", "FAILED", "PENDING_REVIEW"]
      : ["PENDING_EXTRACTION", "FAILED"],
    now,
    reclaimBefore,
    ...(deferLast && { deferAtCount: draft.extractionAttemptCount }),
  })

  if (!claimed) {
    return fail("IN_PROGRESS", "EXTRACTION_IN_PROGRESS", "Claim concurrent échoué", {
      draftId: draft.id,
    })
  }

  let claimVersion = claimed.version
  const attemptNumber = draft.extractionAttemptCount + 1
  let pendingCharge = deferLast
  const contentHashAtClaim = sourceHash
  const messageText = content?.normalizedText ?? ""

  log("EXTRACTION_STARTED", {
    draftId: draft.id,
    hashPrefix: contentHashPrefix(contentHashAtClaim),
    attemptCount: attemptNumber,
    sourceKind,
  })

  try {
    const loadBytes = deps.loadAttachmentBytes ?? defaultAttachmentBytesLoader
    const attachmentList = attachments
    const loadPlan = planAttachmentLoads(attachmentList, { visionEnabled, xlsxEnabled })
    const withBytes = await Promise.all(
      attachmentList.map(async (a, index) => {
        let bytes: Buffer | null = null
        if (loadPlan[index] === "LOAD") {
          try {
            bytes = await loadBytes({
              filename: a.filename,
              mimeType: a.mimeType,
              storagePublicId: a.storagePublicId,
              status: a.status,
            })
          } catch {
            bytes = null
          }
        }
        return {
          ...(a.id ? { id: a.id } : {}),
          filename: a.filename,
          mimeType: a.mimeType,
          category: a.category,
          sizeBytes: a.sizeBytes,
          status: a.status,
          bytes,
          loadSkippedForBudget: loadPlan[index] === "BUDGET",
        }
      })
    )

    assertBeforeDeadline(deadlineAt)
    const reading = await readAttachmentsForExtraction(withBytes, { ...visionOptions, deadlineAt })
    assertBeforeDeadline(deadlineAt)
    const excerpts = reading.excerpts
    // P1-1 — association par id de pièce (homonymes possibles), repli nom de fichier
    // uniquement pour des lignes sans id (fakes historiques).
    const outcomeKey = (o: { attachmentId?: string; filename: string }) =>
      o.attachmentId ? `id:${o.attachmentId}` : `fn:${o.filename}`
    const visualKeys = new Set(
      reading.outcomes.filter((o) => o.outcome === "READ_VISION").map(outcomeKey)
    )
    const attachmentByKey = new Map(
      attachmentList.map((a) => [a.id ? `id:${a.id}` : `fn:${a.filename.slice(0, 255)}`, a])
    )
    const enrichedText = appendAttachmentTextToBody(messageText, excerpts)

    const pdfWarnings = reading.pdfOutcomes.flatMap((o) => {
      const code = o.status
      const key = outcomeKey(o)
      const att = attachmentByKey.get(key)
      const isPlan = att?.category === "PLAN"
      const warnings = [
        catalogWarning(code, {
          field: isPlan ? "PLAN" : o.filename,
          source: "SERVICE",
        }),
      ]
      if (
        isPlan &&
        (code === "PDF_NO_TEXT_LAYER" || code === "PDF_PARSE_FAILED") &&
        // Lu en vision (cette pièce précise) : n'est plus « illisible ».
        !visualKeys.has(key)
      ) {
        warnings.push(
          catalogWarning("REQUIRED_DOCUMENT_UNREADABLE", {
            field: "PLAN",
            source: "SERVICE",
          })
        )
      }
      return warnings
    })
    // Borné : les issues détaillées restent dans extractedData.attachmentReadOutcomes.
    const attachmentWarnings = [...pdfWarnings, ...readOutcomeWarnings(reading.outcomes)].slice(0, 30)
    let attachmentReadOutcomes = reading.outcomes

    log("EXTRACTION_ATTACHMENTS_READ", {
      draftId: draft.id,
      textCount: excerpts.length,
      visualCount: reading.visuals.length,
      outcomeCount: attachmentReadOutcomes.length,
    })

    // PJ seules mais rien de lisible au final (ex. PDF scanné, vision OFF) :
    // échec terminal explicite, issues de lecture persistées pour l'UI.
    if (
      sourceKind === "ATTACHMENTS_ONLY" &&
      excerpts.length === 0 &&
      reading.visuals.length === 0
    ) {
      // P2-2 — aucun écrasement des champs proposés existants : FAILED via
      // markFailed + fusion des issues de lecture dans extractedData.
      const marked = await repository.markFailedWhileExtracting({
        companyId,
        draftId: draft.id,
        expectedVersion: claimVersion,
        errorCode: "CONTENT_MISSING",
        now: nowFn(),
        warnings: attachmentWarnings.slice(0, 50),
        extractionRetryable: resolveExtractionRetryableForError("CONTENT_MISSING"),
        extractedDataMerge: { sourceKind, attachmentReadOutcomes },
      })
      const persistOutcome = marked === "OK" ? ("OK" as const) : ("STATE_CHANGED" as const)
      const mapped = mapPersistOutcome(persistOutcome, draft.id)
      if (mapped) return mapped
      log("EXTRACTION_FAILED", {
        draftId: draft.id,
        code: "CONTENT_MISSING",
        hashPrefix: contentHashPrefix(contentHashAtClaim),
      })
      return fail(
        "FAILED",
        "CONTENT_MISSING",
        "Contenu message absent et aucune pièce jointe exploitable",
        {
          draftId: draft.id,
          status: "FAILED",
          attemptCount: attemptNumber,
          maxAttempts,
        }
      )
    }

    if (checkAuto) {
      // La lecture des pièces peut être longue. Recontrôler au dernier moment.
      if (!(await ensureOrchestratorOwned(executionContext))) return failLeaseStolen(draft.id)
      const refused = await checkAuto()
      const fence = isOrchestratorAutoContext(executionContext)
        ? resolveOrchestratorAutoTransactionalFence(executionContext.capability) : undefined
      if (isOrchestratorAutoContext(executionContext) && !fence) return failLeaseStolen(draft.id)
      if (refused) {
        // Un seul nouvel essai si la transaction échoue. La version réservée et
        // le verrou sont vérifiés à chaque fois, donc aucune double restitution.
        let released = false
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            released = await repository.releaseUnsentAutoClaim(draft, fence, deferLast)
            break
          } catch {
            if (attempt === 0) continue
            // État de la transaction inconnu. Ne pas enregistrer un échec fournisseur.
            log("EXTRACTION_RELEASE_UNCONFIRMED", { draftId: draft.id })
            return fail("FAILED", "INTERNAL_ERROR", "Libération de la tentative non confirmée", { draftId: draft.id })
          }
        }
        if (!released) {
          if (!(await ensureOrchestratorOwned(executionContext))) return failLeaseStolen(draft.id)
          return fail("STATE_CHANGED", "EXTRACTION_STATE_CHANGED", "Brouillon modifié", { draftId: draft.id })
        }
        return refused
      }
      if (deferLast) {
        let charged: boolean
        try {
          charged = await repository.consumeDeferredAttempt(draft, fence)
        } catch {
          // Un résultat transactionnel inconnu interdit l'envoi et un deuxième débit.
          log("EXTRACTION_CHARGE_UNCONFIRMED", { draftId: draft.id })
          return fail("FAILED", "INTERNAL_ERROR", "Tentative non confirmée", { draftId: draft.id })
        }
        if (!charged) {
          if (!(await ensureOrchestratorOwned(executionContext))) return failLeaseStolen(draft.id)
          return fail("STATE_CHANGED", "EXTRACTION_STATE_CHANGED", "Réservation ou accès IA modifié", { draftId: draft.id })
        }
        // Le débit invalide toute lecture antérieure, y compris une reprise manuelle.
        claimVersion++
        pendingCharge = false
      }
    }

    const providerBudgetMs = Math.min(
      deps.timeoutMs ?? getExtractionTimeoutMs(),
      deadlineAt - Date.now()
    )
    if (providerBudgetMs < MIN_PROVIDER_BUDGET_MS) throw deadlineError()

    const raw = await withTimeout(
      provider.extract({
        subject: message?.subject ?? null,
        normalizedText: enrichedText,
        locale: "fr-FR",
        attachmentMetadata: attachments.map((a) => ({
          filename: a.filename,
          mimeType: a.mimeType,
          category: a.category,
          sizeBytes: a.sizeBytes,
        })),
        attachmentTextExcerpts: excerpts,
        ...(reading.visuals.length > 0 ? { attachmentVisuals: reading.visuals } : {}),
        extractionSchemaVersion: EXTRACTION_SCHEMA_VERSION,
      }),
      providerBudgetMs
    )

    // P1-3 — le provider a rejeté les visuels et relancé en texte seul :
    // les pièces concernées ne sont PAS lues (issue honnête).
    if (raw.warnings.some((w) => w.code === "VISUAL_INPUTS_DROPPED")) {
      attachmentReadOutcomes = attachmentReadOutcomes.map((o) =>
        o.outcome === "READ_VISION" ? { ...o, outcome: "FAILED" as const, reason: "PROVIDER_REJECTED" } : o
      )
    }

    if (!(await ensureOrchestratorOwned(executionContext))) {
      log("EXTRACTION_LEASE_STOLEN_AFTER_PROVIDER", { draftId: draft.id })
      return failLeaseStolen(draft.id)
    }

    let normalized: ReturnType<typeof normalizeProviderResult>
    try {
      normalized = normalizeProviderResult(raw)
      normalized = applyDeterministicPostEnrichment(normalized, {
        subject: message?.subject ?? null,
        body: enrichedText,
        receivedAt: message?.receivedAt ?? null,
      })
    } catch {
      const marked = await repository.markFailedWhileExtracting({
        companyId,
        draftId: draft.id,
        expectedVersion: claimVersion,
        errorCode: "PROVIDER_INVALID_OUTPUT",
        now: nowFn(),
        extractionRetryable: resolveExtractionRetryableForError("PROVIDER_INVALID_OUTPUT"),
      })
      if (marked === "STATE_CHANGED") {
        return fail("STATE_CHANGED", "EXTRACTION_STATE_CHANGED", "État draft modifié", {
          draftId: draft.id,
        })
      }
      return fail("FAILED", "PROVIDER_INVALID_OUTPUT", "Sortie provider invalide", {
        draftId: draft.id,
      })
    }

    const attachmentsContributed = excerpts.length > 0 || reading.visuals.length > 0
    const derivedWarnings = attachmentsContributed
      ? attachmentDerivedFieldWarnings({
          fields: normalized.fields as unknown as Record<string, unknown>,
          evidenceData: normalized.evidenceData,
          mailHaystack: `${message?.subject ?? ""}\n${messageText}`,
        })
      : []
    const gate = evaluateExtractionGate(normalized.fields, [
      // Les marqueurs de provenance sont une barrière AUTO : les conserver avant
      // les avertissements non fiables du provider (liste persistée limitée à 50).
      ...derivedWarnings,
      ...normalized.warnings,
      ...attachmentWarnings,
    ])
    const completedAt = nowFn()
    const extractedData = {
      ...buildExtractedDataPayload(normalized.fields, normalized.evidenceData, contentHashAtClaim),
      sourceKind,
      attachmentReadOutcomes,
    }

    if (!gate.pass) {
      const errorCode = gate.failureCode ?? "CONTENT_INSUFFICIENT"
      const extractionRetryable = resolveExtractionRetryableForError(errorCode)
      // P2-2 — PJ seules : ne jamais écraser les champs proposés d'un brouillon
      // (ex. PENDING_REVIEW relancé) par les nulls d'un échec.
      const persistOutcome = sourceKind === "ATTACHMENTS_ONLY"
        ? (await repository.markFailedWhileExtracting({
            companyId,
            draftId: draft.id,
            expectedVersion: claimVersion,
            errorCode,
            now: completedAt,
            warnings: gate.warnings,
            extractionRetryable,
            extractedDataMerge: { sourceKind, attachmentReadOutcomes },
          })) === "OK"
          ? ("OK" as const)
          : ("STATE_CHANGED" as const)
        : await repository.persistExtraction({
        companyId,
        draftId: draft.id,
        expectedVersion: claimVersion,
        expectedContentHash: contentHashAtClaim,
        sourceKind,
        status: "FAILED",
        fields: normalized.fields,
        confidenceData: normalized.confidenceData,
        warningData: gate.warnings,
        extractedData,
        providerId: normalized.providerId,
        model: normalized.model,
        errorCode,
        now: completedAt,
        extractionRetryable,
      })
      const mapped = mapPersistOutcome(persistOutcome, draft.id)
      if (mapped) {
        log("EXTRACTION_FAILED", {
          draftId: draft.id,
          code: mapped.code,
          hashPrefix: contentHashPrefix(contentHashAtClaim),
        })
        return mapped
      }
      log("EXTRACTION_FAILED", {
        draftId: draft.id,
        code: errorCode,
        hashPrefix: contentHashPrefix(contentHashAtClaim),
      })
      // R7 — runtime aligné sur la décision persistée (pas attemptCount seul).
      const retryAllowed =
        extractionRetryable && attemptNumber < maxAttempts
      return fail(
        retryAllowed ? "RETRY_ALLOWED" : "FAILED",
        errorCode,
        "Extraction échouée (gate métier)",
        {
          draftId: draft.id,
          status: "FAILED",
          attemptCount: attemptNumber,
          maxAttempts,
        }
      )
    }

    const postExtractStart = normalized.fields.requestedStartDate
      ? new Date(`${normalized.fields.requestedStartDate}T00:00:00.000Z`)
      : null
    const postExtractEnd = normalized.fields.requestedEndDate
      ? new Date(`${normalized.fields.requestedEndDate}T00:00:00.000Z`)
      : null
    const workPeriod = classifyWorkPeriod(postExtractStart, postExtractEnd, completedAt)
    const successStatus = workPeriod === "OBSOLETE" ? ("OBSOLETE" as const) : ("PENDING_REVIEW" as const)

    const persistOutcome = await repository.persistExtraction({
      companyId,
      draftId: draft.id,
      expectedVersion: claimVersion,
      expectedContentHash: contentHashAtClaim,
      sourceKind,
      status: successStatus,
      fields: normalized.fields,
      confidenceData: normalized.confidenceData,
      warningData: gate.warnings,
      extractedData,
      providerId: normalized.providerId,
      model: normalized.model,
      errorCode: null,
      now: completedAt,
    })

    const mapped = mapPersistOutcome(persistOutcome, draft.id)
    if (mapped) {
      log("EXTRACTION_FAILED", {
        draftId: draft.id,
        code: mapped.code,
        hashPrefix: contentHashPrefix(contentHashAtClaim),
      })
      return mapped
    }

    log("EXTRACTION_SUCCEEDED", {
      draftId: draft.id,
      hashPrefix: contentHashPrefix(contentHashAtClaim),
      warningCount: gate.warnings.length,
      workPeriod,
      status: successStatus,
    })

    const extractedResult: ExtractDraftResult = {
      ok: true,
      outcome: "EXTRACTED",
      draftId: draft.id,
      status: successStatus,
      contentHashAtExtraction: contentHashAtClaim,
      warningCount: gate.warnings.length,
    }

    // AUTO : uniquement ORCHESTRATOR_AUTO + ownership encore valide.
    // OBSOLETE : jamais d’auto-decision (pas d’auto-approve / conversion).
    // Perte de lease après persist : mutation conservée, run ≠ SUCCESS.
    // LOT-3C XOR : postExtractionStepsEnabled=true ⇒ hook legacy interdit.
    if (successStatus === "PENDING_REVIEW" && isOrchestratorAutoContext(executionContext)) {
      if (await ensureOrchestratorOwned(executionContext)) {
        const postSteps = Boolean(deps.postExtractionStepsEnabled)
        if (!postSteps) {
          // LOT-3G-R1 — fence authentique WeakMap uniquement (jamais reconstruit).
          const fence = resolveOrchestratorAutoTransactionalFence(
            executionContext.capability
          )
          const hookOutcome = await executeLegacyAutoDecisionAfterExtractionPersist({
            companyId,
            draftId: draft.id,
            transactionalOwnershipFence: fence,
            runAutoDecisionAfterExtraction: deps.runAutoDecisionAfterExtraction,
            log,
          })
          if (hookOutcome === "LEASE_STOLEN") {
            return failLeaseStolen(draft.id, { status: successStatus })
          }
        }
        return extractedResult
      }
      log("AUTO_DECISION_SKIPPED_LEASE_STOLEN", { draftId: draft.id })
      return failLeaseStolen(draft.id, { status: successStatus })
    }

    return extractedResult
  } catch (error) {
    if (!(await ensureOrchestratorOwned(executionContext))) {
      log("EXTRACTION_LEASE_STOLEN_AFTER_PROVIDER", { draftId: draft.id })
      return failLeaseStolen(draft.id)
    }

    const completedAt = nowFn()
    let code: ExtractionErrorCode = "INTERNAL_ERROR"
    /** Deny-by-default hors ExtractionProviderError ; enveloppe timeout = retryable true (cause budget). */
    let providerRetryableFlag: boolean | undefined
    if (isExtractionProviderError(error)) {
      code = error.code
      providerRetryableFlag = error.retryable
    } else if (
      error instanceof Error &&
      (error.message === "PROVIDER_TIMEOUT" ||
        (error as { code?: string }).code === "PROVIDER_TIMEOUT")
    ) {
      code = "PROVIDER_TIMEOUT"
      providerRetryableFlag = true
    }

    const extractionRetryable = resolveExtractionRetryableForError(
      code,
      providerRetryableFlag
    )

    const warningCode =
      code === "PROVIDER_TIMEOUT"
        ? "PROVIDER_TIMEOUT"
        : code === "PROVIDER_UNAVAILABLE"
          ? "PROVIDER_UNAVAILABLE"
          : null

    const marked = await repository.markFailedWhileExtracting({
      companyId,
      draftId: draft.id,
      expectedVersion: claimVersion,
      errorCode: code,
      now: completedAt,
      ...(pendingCharge && { deferAtCount: draft.extractionAttemptCount }),
      warnings: warningCode ? [catalogWarning(warningCode, { source: "SERVICE" })] : [],
      extractionRetryable,
    })

    if (marked === "STATE_CHANGED") {
      log("EXTRACTION_FAILED", {
        draftId: draft.id,
        code: "EXTRACTION_STATE_CHANGED",
        hashPrefix: contentHashPrefix(contentHashAtClaim),
      })
      return fail("STATE_CHANGED", "EXTRACTION_STATE_CHANGED", "État draft modifié", {
        draftId: draft.id,
      })
    }

    log("EXTRACTION_FAILED", {
      draftId: draft.id,
      code,
      hashPrefix: contentHashPrefix(contentHashAtClaim),
    })

    const retryAllowed =
      extractionRetryable && attemptNumber < maxAttempts
    return fail(retryAllowed ? "RETRY_ALLOWED" : "FAILED", code, "Échec provider / timeout", {
      draftId: draft.id,
      status: "FAILED",
      attemptCount: attemptNumber,
      maxAttempts,
    })
  }
}

/**
 * Wrapper UI — ordre historique : flags capacité → AuthZ ADMIN|SUPER_ADMIN → core.
 * Le wrapper système OPS-004 n’emprunte pas ce chemin.
 */
export async function runDraftExtraction(
  input: RunDraftExtractionInput,
  deps: ExtractionServiceDeps = {}
): Promise<ExtractDraftResult> {
  if (!isAcquisitionEnabled()) {
    return fail("DISABLED", "ACQUISITION_DISABLED", "Acquisition désactivée")
  }
  if (!isAcquisitionContentFetchEnabled()) {
    return fail("DISABLED", "CONTENT_FETCH_DISABLED", "Fetch contenu désactivé")
  }
  if (!isAcquisitionExtractionEnabled()) {
    return fail("DISABLED", "EXTRACTION_DISABLED", "Extraction désactivée")
  }
  if (
    (input.actor.role !== "SYSTEM" && !ALLOWED_ROLES.has(input.actor.role)) ||
    !input.actor.companyId
  ) {
    return fail("FORBIDDEN", "EXTRACTION_FORBIDDEN", "Accès refusé")
  }
  // Extraction par l'IA (Anthropic) : mêmes verrous que les autres fonctions d'IA, avant tout envoi.
  // Le fournisseur déterministe (sans IA) reste utilisable sans accord.
  // Acteur SYSTEM : seul l'interrupteur de la société compte (pas d'utilisateur pour donner son accord).
  if (getExtractionProviderId() !== "deterministic") {
    const check =
      deps.checkAiAccess ??
      ((args: { companyId: string; userId: string | null }) => defaultCheckAiAccess(prisma, args))
    const access = await check({
      companyId: input.actor.companyId,
      userId: input.actor.role === "SYSTEM" ? null : input.actor.userId,
    })
    if (!access.ok) {
      return fail(
        access.code === "AI_DISABLED_FOR_COMPANY" ? "DISABLED" : "FORBIDDEN",
        access.code,
        access.message
      )
    }
  }
  return runDraftExtractionCore(
    {
      companyId: input.actor.companyId,
      draftId: input.draftId,
      force: input.force,
      now: input.now,
      executionContext: UI_MANUAL_EXTRACTION_CONTEXT,
    },
    input.deadlineAt != null ? { ...deps, deadlineAt: input.deadlineAt } : deps
  )
}

/**
 * Wrapper système OPS-004 — aucun Role / faux ADMIN.
 * force toujours false. Appel uniquement après auth cron réussie.
 * Contexte UNIT_CRON : extraction possible, AUTO impossible, pas de lease.
 */
export async function runDraftExtractionSystem(
  input: { companyId: string; draftId: string; now?: () => Date },
  deps: ExtractionServiceDeps = {}
): Promise<ExtractDraftResult> {
  return runDraftExtractionCore(
    {
      companyId: input.companyId,
      draftId: input.draftId,
      force: false,
      now: input.now,
      executionContext: UNIT_CRON_EXTRACTION_CONTEXT,
    },
    deps
  )
}

/**
 * Chemin orchestrateur — exporté pour le wiring workers uniquement.
 * AUTHENTIFIE la capability via WeakMap privé : { ensureOwned } n’est jamais OWNED.
 */
export async function runDraftExtractionOrchestrated(
  input: { companyId: string; draftId: string; now?: () => Date },
  capability: OrchestratorAutoCapability,
  deps: ExtractionServiceDeps = {}
): Promise<ExtractDraftResult> {
  return runDraftExtractionCore(
    {
      companyId: input.companyId,
      draftId: input.draftId,
      force: false,
      now: input.now,
      executionContext: { kind: "ORCHESTRATOR_AUTO", capability },
    },
    deps
  )
}
