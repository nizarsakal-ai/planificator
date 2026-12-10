/**
 * Copie des fichiers Cloudinary existants vers OVH Object Storage — types communs (aucune dépendance réseau ni base).
 *
 * Le service (service.ts) ne connaît que ces contrats : une base (BackfillRepository), une source (BackfillSource,
 * Cloudinary en production) et une cible (ObjectStorage, OVH en production). Les tests branchent des doubles en mémoire.
 */

/** Familles de fichiers copiées, dans l'ordre de traitement. */
export const BACKFILL_CATEGORIES = [
  "documents",
  "signatures",
  "avatars",
  "receipts",
  "acquisition",
  "vehicle-documents",
  "vehicle-imports",
] as const

export type BackfillCategory = (typeof BACKFILL_CATEGORIES)[number]

export type LegacyBackfillCategory = "documents" | "signatures" | "avatars" | "receipts"

/** Enregistrement encore chez Cloudinary, tel que lu en base (aucune donnée n'est journalisée hormis `id`). */
export type BackfillRecord =
  | {
      category: "documents"
      id: string
      companyId: string
      worksiteId: string
      url: string
      name: string
      mimeType: string | null
    }
  | { category: "signatures" | "avatars" | "receipts"; id: string; companyId: string; url: string }
  | {
      category: "acquisition"
      id: string
      companyId: string
      acquisitionMessageId: string
      storagePublicId: string
      filename: string
      mimeType: string
      sizeBytes: number
      sha256: string | null
    }
  | {
      category: "vehicle-documents"
      id: string
      storageKey: string
      sizeBytes: number
      sha256: string
    }
  | {
      category: "vehicle-imports"
      id: string
      storageId: string
      sourceHash: string
    }

/**
 * Mise à jour à faire en base, une fois l'objet OVH vérifié. Toujours gardée par l'ancienne valeur : si la ligne a
 * changé entre-temps (nouvel envoi, suppression…), rien n'est écrasé et `applyRelocation` renvoie false.
 */
export type BackfillUpdate =
  | { category: LegacyBackfillCategory; id: string; oldUrl: string; newUrl: string }
  | { category: "acquisition"; id: string; oldPublicId: string; newRef: string }
  | { category: "vehicle-documents"; id: string; storageKey: string }
  | { category: "vehicle-imports"; id: string; oldStorageId: string; newStorageId: string }

export interface BackfillRepository {
  /** Nombre d'enregistrements encore chez Cloudinary. */
  countRemaining(category: BackfillCategory): Promise<number>
  /** Lot d'enregistrements encore chez Cloudinary (ordre aléatoire : un échec durable ne bloque pas les autres). */
  listBatch(category: BackfillCategory, limit: number): Promise<BackfillRecord[]>
  /** UPDATE unique gardé par l'ancienne valeur. true si la ligne a été modifiée. */
  applyRelocation(update: BackfillUpdate): Promise<boolean>
}

/** Où lire le fichier chez Cloudinary. */
export type BackfillSourceRef =
  | { kind: "public-url"; url: string }
  | { kind: "private-raw"; publicId: string }

export interface BackfillSourceFile {
  bytes: Uint8Array
  contentType: string | null
}

export interface BackfillSource {
  /** Configuration présente (aucun appel réseau). */
  isConfigured(): boolean
  /** Télécharge le fichier ; jette une `BackfillError` (code seulement, jamais d'adresse). */
  fetch(ref: BackfillSourceRef, options: { maxBytes: number; timeoutMs: number }): Promise<BackfillSourceFile>
}

export type BackfillMode = "off" | "check" | "dry-run" | "copy"

/** Codes d'échec journalisés (jamais d'adresse, de clé ni de nom de fichier). */
export type BackfillReason =
  | "SOURCE_NOT_CONFIGURED"
  | "SOURCE_NOT_FOUND"
  | "SOURCE_HTTP_ERROR"
  | "SOURCE_FETCH_FAILED"
  | "SOURCE_TIMEOUT"
  | "SOURCE_TOO_LARGE"
  | "SOURCE_EMPTY"
  | "UNSUPPORTED_REFERENCE"
  | "KEY_INVALID"
  | "SIZE_MISMATCH"
  | "SHA_MISMATCH"
  | "TARGET_NOT_CONFIGURED"
  | "TARGET_PUT_FAILED"
  | "TARGET_CONFLICT"
  | "TARGET_VERIFY_FAILED"
  | "DB_GUARD_REJECTED"
  | "DB_UPDATE_FAILED"
  | "LIST_FAILED"
  | "UNEXPECTED"

export class BackfillError extends Error {
  constructor(readonly code: BackfillReason) {
    super(code)
    this.name = "BackfillError"
  }
}

export interface BackfillCategoryCounts {
  /** Restant chez Cloudinary après ce passage. */
  remaining: number
  /** Copiés et basculés en base (mode copy). */
  copied: number
  /** Téléchargés et contrôlés sans rien écrire (mode dry-run). */
  verified: number
  /** Ligne modifiée entre-temps : rien écrasé, rien compté comme échec. */
  skipped: number
  failed: number
}

export interface BackfillFailure {
  category: BackfillCategory
  recordId: string
  reason: BackfillReason
}

export interface BackfillSummary {
  mode: BackfillMode
  status: "SKIPPED" | "DONE" | "FAILED"
  /** Présent en mode check : test d'écriture / lecture / suppression chez OVH. */
  healthcheck?: "OK" | BackfillReason
  /** Nom de l'erreur S3 et statut HTTP du test de connexion en échec (aucune donnée sensible). */
  healthcheckDetail?: { step: "put" | "head" | "get" | "delete"; error: string; status: number | null }
  /** Passage interrompu avant tout fichier (base illisible, OVH non configuré en mode copy). */
  error?: BackfillReason
  sourceConfigured?: boolean
  /** Lot interrompu par la limite de temps ou de nombre de fichiers. */
  budgetExhausted?: boolean
  durationMs: number
  categories: Partial<Record<BackfillCategory, BackfillCategoryCounts>>
  failures: BackfillFailure[]
}
