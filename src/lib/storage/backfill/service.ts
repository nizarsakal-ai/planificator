/**
 * Copie des fichiers Cloudinary existants vers OVH Object Storage, par petits lots, côté serveur (cron Vercel).
 *
 * Réglage `FILE_STORAGE_BACKFILL_MODE` :
 * - absent / "off" (ou valeur inconnue) : rien n'est fait ;
 * - "check"   : test d'écriture / lecture / suppression d'un petit objet `_healthcheck/…` chez OVH, puis décompte des
 *               fichiers restant chez Cloudinary par famille. Aucune copie ;
 * - "dry-run" : pour un lot, téléchargement depuis Cloudinary et contrôle de la taille et de l'empreinte SHA-256.
 *               Rien n'est écrit, ni chez OVH ni en base ;
 * - "copy"    : copie réelle. Pour chaque fichier : téléchargement, contrôle, écriture OVH sans écrasement, relecture
 *               de la taille, puis UNE mise à jour en base gardée par l'ancienne valeur.
 *
 * Garanties : rien n'est jamais supprimé chez Cloudinary ; un échec sur un fichier n'arrête pas le lot et le fichier
 * est retenté au passage suivant ; un passage relancé ne recopie rien (clés déterministes, base déjà basculée).
 * Journal : UNE ligne JSON par passage, préfixée `[file-storage-backfill]`, avec des compteurs et, pour chaque échec,
 * seulement {famille, identifiant d'enregistrement, code}. Jamais d'adresse, de lien signé, de clé ni de nom de fichier.
 */
import { createHash, randomUUID } from "node:crypto"
import { isObjectStorageNotConfigured, type ObjectStorage } from "../object-storage"
import { planNeedsBytes, planRelocation, type BackfillPlan } from "./plan"
import {
  BACKFILL_CATEGORIES,
  BackfillError,
  type BackfillCategory,
  type BackfillCategoryCounts,
  type BackfillMode,
  type BackfillReason,
  type BackfillRecord,
  type BackfillRepository,
  type BackfillSource,
  type BackfillSummary,
} from "./types"

export const FILE_STORAGE_BACKFILL_MODE_ENV = "FILE_STORAGE_BACKFILL_MODE" as const
export const BACKFILL_LOG_PREFIX = "[file-storage-backfill]" as const

export function getBackfillMode(env: Record<string, string | undefined> = process.env): BackfillMode {
  const value = env[FILE_STORAGE_BACKFILL_MODE_ENV]?.trim().toLowerCase()
  return value === "check" || value === "dry-run" || value === "copy" ? value : "off"
}

export interface BackfillLimits {
  /** Fichiers traités au plus par passage, toutes familles confondues. */
  maxFiles: number
  /** Au-delà, plus aucun nouveau fichier n'est commencé dans ce passage. */
  maxDurationMs: number
  /** Délai maximal d'un téléchargement Cloudinary. */
  fetchTimeoutMs: number
}

export const DEFAULT_BACKFILL_LIMITS: BackfillLimits = { maxFiles: 25, maxDurationMs: 40_000, fetchTimeoutMs: 15_000 }

const MAX_LOGGED_FAILURES = 50

export interface BackfillDeps {
  mode: BackfillMode
  repo: BackfillRepository
  source: BackfillSource
  /** Stockage OVH ; peut jeter `ObjectStorageNotConfiguredError`. */
  target: () => ObjectStorage
  limits?: Partial<BackfillLimits>
  now?: () => number
}

const sha256Hex = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex")

function emptyCounts(remaining: number): BackfillCategoryCounts {
  return { remaining, copied: 0, verified: 0, skipped: 0, failed: 0 }
}

function reasonOf(error: unknown): BackfillReason {
  if (error instanceof BackfillError) return error.code
  if (isObjectStorageNotConfigured(error)) return "TARGET_NOT_CONFIGURED"
  return "UNEXPECTED"
}

/** Test complet chez OVH avec un objet jetable : écriture sans écrasement, taille, relecture octet par octet, suppression. */
/** Détail sûr d'une erreur S3 (nom de l'erreur et statut HTTP seulement : jamais de clé, d'adresse ni de secret). */
export type HealthcheckDetail = { step: "put" | "head" | "get" | "delete"; error: string; status: number | null }

function describeStorageError(step: HealthcheckDetail["step"], error: unknown): HealthcheckDetail {
  const e = error as { name?: unknown; Code?: unknown; $metadata?: { httpStatusCode?: unknown } } | null
  const raw = typeof e?.Code === "string" ? e.Code : typeof e?.name === "string" ? e.name : "Unknown"
  const safe = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(raw) ? raw : "Unknown"
  const status = typeof e?.$metadata?.httpStatusCode === "number" ? e.$metadata.httpStatusCode : null
  return { step, error: safe, status }
}

export async function objectStorageHealthcheck(
  storage: ObjectStorage,
  onError?: (detail: HealthcheckDetail) => void,
): Promise<"OK" | BackfillReason> {
  const key = `_healthcheck/file-storage-backfill-${randomUUID()}.txt`
  const body = new TextEncoder().encode(`planificator healthcheck ${randomUUID()}`)
  let written = false
  let step: HealthcheckDetail["step"] = "put"
  try {
    const { created } = await storage.put(key, body, { contentType: "text/plain", ifNoneMatch: true })
    if (!created) return "TARGET_CONFLICT"
    written = true
    step = "head"
    const head = await storage.head(key)
    if (!head || head.contentLength !== body.byteLength) return "TARGET_VERIFY_FAILED"
    step = "get"
    const object = await storage.get(key)
    if (!object || Buffer.compare(Buffer.from(object.body), Buffer.from(body)) !== 0) return "TARGET_VERIFY_FAILED"
    step = "delete"
    await storage.delete(key)
    written = false
    if (await storage.head(key)) return "TARGET_VERIFY_FAILED"
    return "OK"
  } catch (error) {
    if (isObjectStorageNotConfigured(error)) return "TARGET_NOT_CONFIGURED"
    onError?.(describeStorageError(step, error))
    return step === "put" ? "TARGET_PUT_FAILED" : "TARGET_VERIFY_FAILED"
  } finally {
    if (written) await storage.delete(key).catch(() => undefined)
  }
}

type RecordOutcome = { kind: "copied" | "verified" | "skipped" } | { kind: "failed"; reason: BackfillReason }

async function processRecord(
  record: BackfillRecord,
  mode: "dry-run" | "copy",
  deps: { repo: BackfillRepository; source: BackfillSource; target: ObjectStorage | null; fetchTimeoutMs: number },
): Promise<RecordOutcome> {
  try {
    // Sans empreinte enregistrée (pièce Acquisition), la clé dépend du SHA-256 réel : plan provisoire pour la lecture.
    const provisional = planRelocation(record, planNeedsBytes(record) ? "0".repeat(64) : undefined)
    const file = await deps.source.fetch(provisional.source, {
      maxBytes: provisional.maxBytes,
      timeoutMs: deps.fetchTimeoutMs,
    })
    const bytes = file.bytes
    if (bytes.byteLength === 0) throw new BackfillError("SOURCE_EMPTY")
    if (bytes.byteLength > provisional.maxBytes) throw new BackfillError("SOURCE_TOO_LARGE")
    const sha256 = sha256Hex(bytes)
    const plan: BackfillPlan = planNeedsBytes(record) ? planRelocation(record, sha256) : provisional
    if (plan.expectedSize !== null && plan.expectedSize !== bytes.byteLength) throw new BackfillError("SIZE_MISMATCH")
    if (plan.expectedSha256 !== null && plan.expectedSha256 !== sha256) throw new BackfillError("SHA_MISMATCH")
    if (mode === "dry-run") return { kind: "verified" }

    const target = deps.target
    if (!target) throw new BackfillError("TARGET_NOT_CONFIGURED")
    let created: boolean
    try {
      ;({ created } = await target.put(plan.key, bytes, { contentType: plan.contentType, ifNoneMatch: true }))
    } catch {
      throw new BackfillError("TARGET_PUT_FAILED")
    }
    if (!created) {
      // Objet déjà là (passage précédent interrompu avant la mise à jour en base) : rattaché seulement s'il est identique.
      let existing
      try { existing = await target.get(plan.key) } catch { throw new BackfillError("TARGET_VERIFY_FAILED") }
      if (!existing || sha256Hex(existing.body) !== sha256) throw new BackfillError("TARGET_CONFLICT")
    }
    let head
    try { head = await target.head(plan.key) } catch { throw new BackfillError("TARGET_VERIFY_FAILED") }
    if (!head || head.contentLength !== bytes.byteLength) throw new BackfillError("TARGET_VERIFY_FAILED")

    // L'objet OVH n'est jamais supprimé ici, même si la ligne a changé : un autre passage peut déjà y pointer.
    return { kind: (await deps.repo.applyRelocation(plan.update)) ? "copied" : "skipped" }
  } catch (error) {
    return { kind: "failed", reason: reasonOf(error) }
  }
}

export async function runFileStorageBackfill(deps: BackfillDeps): Promise<BackfillSummary> {
  const now = deps.now ?? Date.now
  const startedAt = now()
  const limits = { ...DEFAULT_BACKFILL_LIMITS, ...deps.limits }
  const summary: BackfillSummary = { mode: deps.mode, status: "DONE", durationMs: 0, categories: {}, failures: [] }
  const finish = (status: BackfillSummary["status"] = summary.status) => {
    summary.status = status
    summary.durationMs = Math.max(0, now() - startedAt)
    if (summary.failures.length > MAX_LOGGED_FAILURES) summary.failures = summary.failures.slice(0, MAX_LOGGED_FAILURES)
    return summary
  }

  if (deps.mode === "off") return finish("SKIPPED")

  try {
    for (const category of BACKFILL_CATEGORIES) {
      summary.categories[category] = emptyCounts(await deps.repo.countRemaining(category))
    }
  } catch {
    summary.error = "LIST_FAILED"
    return finish("FAILED")
  }
  summary.sourceConfigured = deps.source.isConfigured()

  let target: ObjectStorage | null = null
  try {
    target = deps.target()
  } catch (error) {
    if (deps.mode === "copy" || deps.mode === "check") {
      if (deps.mode === "check") summary.healthcheck = reasonOf(error)
      else summary.error = reasonOf(error)
      return finish(deps.mode === "check" ? "DONE" : "FAILED")
    }
  }

  if (deps.mode === "check") {
    summary.healthcheck = await objectStorageHealthcheck(target!, (detail) => { summary.healthcheckDetail = detail })
    return finish()
  }

  const mode = deps.mode
  let started = 0
  outer: for (const category of BACKFILL_CATEGORIES) {
    const counts = summary.categories[category]!
    if (counts.remaining === 0) continue
    if (started >= limits.maxFiles || now() - startedAt >= limits.maxDurationMs) {
      summary.budgetExhausted = true
      break
    }
    let batch: BackfillRecord[]
    try {
      batch = await deps.repo.listBatch(category, limits.maxFiles - started)
    } catch {
      summary.failures.push({ category, recordId: "-", reason: "LIST_FAILED" })
      counts.failed += 1
      continue
    }
    for (const record of batch) {
      if (started >= limits.maxFiles || now() - startedAt >= limits.maxDurationMs) {
        summary.budgetExhausted = true
        break outer
      }
      started += 1
      const outcome = await processRecord(record, mode, {
        repo: deps.repo,
        source: deps.source,
        target,
        fetchTimeoutMs: limits.fetchTimeoutMs,
      })
      if (outcome.kind === "failed") {
        counts.failed += 1
        summary.failures.push({ category, recordId: record.id, reason: outcome.reason })
      } else {
        counts[outcome.kind] += 1
        if (outcome.kind === "copied") counts.remaining = Math.max(0, counts.remaining - 1)
      }
    }
  }
  return finish()
}

/** La ligne de journal unique du passage : préfixe puis JSON (compteurs, codes, identifiants d'enregistrement). */
export function formatBackfillLog(summary: BackfillSummary): string {
  return `${BACKFILL_LOG_PREFIX} ${JSON.stringify(summary)}`
}

export type { BackfillCategory }
