/**
 * Stockage d'objets privé (OVH Object Storage, compatible S3) — contrat commun et aiguillage.
 *
 * - `FILE_STORAGE_PROVIDER` choisit où vont les NOUVEAUX fichiers : "cloudinary" (défaut, variable absente) ou "ovh".
 * - Les LECTURES ne dépendent jamais de ce réglage : chaque enregistrement dit lui-même où se trouve son fichier
 *   (préfixe `ovh-s3:`, chemin `/api/fichiers/…`, colonne `storageProvider`). Les fichiers Cloudinary existants
 *   restent donc lisibles quel que soit le réglage.
 * - Aucune valeur secrète n'est journalisée ni renvoyée.
 */
import { S3ObjectStorage } from "./s3-object-storage"

export interface ObjectStoragePutOptions {
  contentType?: string
  /** Écrit seulement si la clé n'existe pas (`If-None-Match: *`) ; sinon `{ created: false }`. */
  ifNoneMatch?: boolean
}

export interface ObjectStorageHead {
  contentType: string | null
  contentLength: number | null
}

export interface ObjectStorageObject extends ObjectStorageHead {
  body: Uint8Array
}

export interface ObjectStorage {
  put(key: string, body: Uint8Array, options?: ObjectStoragePutOptions): Promise<{ created: boolean }>
  /** `null` si l'objet n'existe pas. */
  get(key: string): Promise<ObjectStorageObject | null>
  /** `null` si l'objet n'existe pas. */
  head(key: string): Promise<ObjectStorageHead | null>
  /** Idempotent : supprimer un objet absent n'est pas une erreur. */
  delete(key: string): Promise<void>
  /** Lien de lecture signé et bref, à usage serveur uniquement (jamais journalisé ni renvoyé au navigateur). */
  signedGetUrl(key: string, expiresInSeconds: number): Promise<string>
}

export type FileStorageProvider = "cloudinary" | "ovh"

export const FILE_STORAGE_PROVIDER_ENV = "FILE_STORAGE_PROVIDER" as const

/** Fournisseur des nouvelles écritures. Toute valeur autre que "ovh" garde Cloudinary (comportement actuel). */
export function getFileStorageProvider(env: Record<string, string | undefined> = process.env): FileStorageProvider {
  return env[FILE_STORAGE_PROVIDER_ENV]?.trim().toLowerCase() === "ovh" ? "ovh" : "cloudinary"
}

export interface ObjectStorageConfig {
  endpoint: string
  region: string
  bucket: string
  accessKeyId: string
  secretAccessKey: string
}

export const OBJECT_STORAGE_NOT_CONFIGURED = "OBJECT_STORAGE_NOT_CONFIGURED"

/** Erreur « service indisponible » (HTTP 503) : configuration absente, aucun octet envoyé. */
export class ObjectStorageNotConfiguredError extends Error {
  readonly status = 503
  readonly code = OBJECT_STORAGE_NOT_CONFIGURED
  constructor(readonly missing: string[]) {
    super(`${OBJECT_STORAGE_NOT_CONFIGURED}: ${missing.join(", ")}`)
    this.name = "ObjectStorageNotConfiguredError"
  }
}

const REQUIRED_ENV = {
  endpoint: "OVH_S3_ENDPOINT",
  region: "OVH_S3_REGION",
  bucket: "OVH_S3_BUCKET",
  accessKeyId: "OVH_S3_ACCESS_KEY_ID",
  secretAccessKey: "OVH_S3_SECRET_ACCESS_KEY",
} as const

/** Lit la configuration OVH ; jette une erreur 503 qui nomme les variables manquantes (jamais leurs valeurs). */
export function ensureObjectStorageConfigured(env: Record<string, string | undefined> = process.env): ObjectStorageConfig {
  const missing: string[] = []
  const values = {} as Record<keyof ObjectStorageConfig, string>
  for (const [field, name] of Object.entries(REQUIRED_ENV) as [keyof ObjectStorageConfig, string][]) {
    const value = env[name]?.trim()
    if (!value) missing.push(name)
    else values[field] = value
  }
  if (missing.length) throw new ObjectStorageNotConfiguredError(missing)
  let endpoint: URL
  try { endpoint = new URL(values.endpoint) } catch { throw new ObjectStorageNotConfiguredError([REQUIRED_ENV.endpoint]) }
  if (endpoint.protocol !== "https:" && endpoint.hostname !== "127.0.0.1" && endpoint.hostname !== "localhost") {
    throw new ObjectStorageNotConfiguredError([REQUIRED_ENV.endpoint])
  }
  return values
}

/** Origine (https://hôte) des liens signés OVH, pour les contrôles d'origine. `null` si non configuré. */
export function objectStorageOrigin(env: Record<string, string | undefined> = process.env): string | null {
  try { return new URL(ensureObjectStorageConfigured(env).endpoint).origin } catch { return null }
}

export function isObjectStorageNotConfigured(error: unknown): error is ObjectStorageNotConfiguredError {
  return error instanceof ObjectStorageNotConfiguredError
}

// ─── Références enregistrées en base ─────────────────────────────────────────

/**
 * Préfixe des identifiants enregistrés pour un objet OVH (`storagePublicId`, `storageId`…).
 * Les identifiants Cloudinary existants ne contiennent jamais « : » : aucune ambiguïté possible.
 */
export const OVH_S3_REF_PREFIX = "ovh-s3:"

export function toObjectStorageRef(key: string): string {
  return `${OVH_S3_REF_PREFIX}${key}`
}

/** Clé de l'objet si la référence désigne OVH, sinon `null` (référence Cloudinary). */
export function parseObjectStorageRef(ref: string | null | undefined): string | null {
  if (!ref || !ref.startsWith(OVH_S3_REF_PREFIX)) return null
  const key = ref.slice(OVH_S3_REF_PREFIX.length)
  return isSafeObjectKey(key) ? key : null
}

const KEY_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/

/** Clé relative sûre : segments simples, sans `..`, sans barre initiale ni double barre. */
export function isSafeObjectKey(key: string): boolean {
  if (!key || key.length > 900) return false
  return key.split("/").every(segment => KEY_SEGMENT.test(segment) && !segment.includes(".."))
}

// ─── Instance partagée ───────────────────────────────────────────────────────

let override: ObjectStorage | null = null
let cached: ObjectStorage | null = null

/**
 * Stockage OVH du processus, créé à la première utilisation depuis l'environnement.
 * Jette `ObjectStorageNotConfiguredError` (503) si la configuration manque.
 */
export function getObjectStorage(): ObjectStorage {
  if (override) return override
  if (!cached) {
    const config = ensureObjectStorageConfigured()
    cached = new S3ObjectStorage(config)
  }
  return cached
}

/** Tests uniquement : remplace le stockage du processus (ex. stockage en mémoire). `null` rétablit OVH. */
export function setObjectStorageForTests(storage: ObjectStorage | null): void {
  override = storage
}
