/**
 * Véhicules V3 Lot 1 — port de stockage privé des pièces véhicule, chez OVH (conteneur privé, compatible S3).
 * Dossier isolé par entreprise/camion/dossier, clé opaque déterministe (version + empreinte), jamais d'URL publique
 * persistée.
 */
import { MileageDomainError } from "../mileage-domain"
import {
  getObjectStorage,
  isObjectStorageNotConfigured,
  type ObjectStorage,
} from "@/lib/storage/object-storage"

export interface DocumentStorageLocation {
  companyId: string
  truckId: string
  documentId: string
  versionId: string
  sha256: string
  extension: string
}

export interface DocumentStorageStoreResult {
  storageKey: string
  /** true si l'objet a été créé par cet appel ; false si une clé identique existait déjà. */
  created: boolean
}

/**
 * Valeur enregistrée dans VehicleDocumentVersion.storageProvider. La contrainte SQL accepte encore une valeur
 * historique, mais l'application n'écrit et ne lit plus que 'ovh-s3'.
 */
export type DocumentStorageProvider = "ovh-s3"

/** Code renvoyé (HTTP 410) quand une version désigne un fichier hors d'OVH : fichier indisponible. */
export const DOCUMENT_FILE_UNAVAILABLE = "DOCUMENT_FILE_UNAVAILABLE"

export interface DocumentStoragePort {
  /** Fournisseur des nouvelles écritures. */
  readonly provider: DocumentStorageProvider
  store(location: DocumentStorageLocation, bytes: Uint8Array): Promise<DocumentStorageStoreResult>
  /** Compensation best-effort après échec de rattachement ; ne jette jamais pour un objet absent. */
  destroy(storageKey: string): Promise<void>
  /** Lien signé bref, utilisé uniquement côté serveur par le proxy ; jamais journalisé ni renvoyé. */
  createSignedUrl(storageKey: string, expiresAt: Date): Promise<string>
}

const KEY_PREFIX = "planificator"
const SEGMENT = /^[A-Za-z0-9_-]{1,64}$/

export function buildDocumentStorageKey(location: DocumentStorageLocation): string {
  const prefix = KEY_PREFIX
  for (const [name, value] of Object.entries({ companyId: location.companyId, truckId: location.truckId, documentId: location.documentId, versionId: location.versionId })) {
    if (!SEGMENT.test(value)) throw new Error(`VEHICLE_DOCUMENT_STORAGE_SEGMENT_INVALID:${name}`)
  }
  if (!/^[0-9a-f]{64}$/.test(location.sha256)) throw new Error("VEHICLE_DOCUMENT_STORAGE_SHA_INVALID")
  const ext = location.extension.replace(/^\./, "").toLowerCase()
  if (!/^[a-z0-9]{1,8}$/.test(ext)) throw new Error("VEHICLE_DOCUMENT_STORAGE_EXT_INVALID")
  return `${prefix}/${location.companyId}/vehicles/${location.truckId}/documents/${location.documentId}/${location.versionId}-${location.sha256.slice(0, 16)}.${ext}`
}

/** Code 503 renvoyé si la configuration OVH manque ; aucun octet envoyé. */
export const DOCUMENT_STORAGE_NOT_CONFIGURED = "DOCUMENT_STORAGE_NOT_CONFIGURED"

/**
 * Pièces véhicule chez OVH (conteneur privé, compatible S3). Clé déterministe (`buildDocumentStorageKey`),
 * écriture sans écrasement (`If-None-Match: *`), lecture par lien pré-signé bref.
 */
export class S3DocumentStorageAdapter implements DocumentStoragePort {
  readonly provider = "ovh-s3" as const

  constructor(private readonly storage: () => ObjectStorage = getObjectStorage) {}

  private objectStorage(): ObjectStorage {
    try {
      return this.storage()
    } catch (error) {
      if (isObjectStorageNotConfigured(error)) throw new MileageDomainError(DOCUMENT_STORAGE_NOT_CONFIGURED, 503)
      throw error
    }
  }

  async store(location: DocumentStorageLocation, bytes: Uint8Array): Promise<DocumentStorageStoreResult> {
    const storage = this.objectStorage()
    const storageKey = buildDocumentStorageKey(location)
    try {
      const { created } = await storage.put(storageKey, bytes, { contentType: "application/octet-stream", ifNoneMatch: true })
      return { storageKey, created }
    } catch {
      throw new Error("DOCUMENT_STORAGE_FAILED")
    }
  }

  async destroy(storageKey: string): Promise<void> {
    const storage = this.objectStorage()
    try {
      await storage.delete(storageKey)
    } catch {
      console.error("[vehicle-documents][storage] compensation failed", { storageKey })
      throw new Error("DOCUMENT_STORAGE_COMPENSATION_FAILED")
    }
  }

  async createSignedUrl(storageKey: string, expiresAt: Date): Promise<string> {
    const storage = this.objectStorage()
    try {
      return await storage.signedGetUrl(storageKey, Math.max(1, Math.ceil((expiresAt.getTime() - Date.now()) / 1000)))
    } catch {
      throw new Error("DOCUMENT_STORAGE_SIGN_FAILED")
    }
  }
}

export const defaultDocumentStorage: DocumentStoragePort = new S3DocumentStorageAdapter()
