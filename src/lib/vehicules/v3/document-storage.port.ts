/**
 * Véhicules V3 Lot 1 — port de stockage privé des pièces véhicule.
 * Adaptateur Cloudinary dédié : resource_type raw, type authenticated, dossier isolé par
 * entreprise/camion/dossier, clé opaque déterministe (version + empreinte), jamais d'URL
 * publique persistée. Le chantier (upload public) et l'adaptateur Acquisition
 * (lié message/pièce jointe) ne sont pas réutilisés directement, conformément à l'audit.
 */
import { v2 as cloudinary } from "cloudinary"
import { isCloudinaryStorageCollisionError, isCloudinaryUploadApiError, isCloudinaryExistingAssetResponse } from "@/lib/acquisition/attachments/attachment-storage.port"
import { ensureCloudinaryConfigured } from "../cloudinary-config"
import { MileageDomainError } from "../mileage-domain"
import {
  getFileStorageProvider,
  getObjectStorage,
  isObjectStorageNotConfigured,
  type FileStorageProvider,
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

/** Valeur enregistrée dans VehicleDocumentVersion.storageProvider (contrainte SQL : 'cloudinary' ou 'ovh-s3'). */
export type DocumentStorageProvider = "cloudinary" | "ovh-s3"

export interface DocumentStoragePort {
  /** Fournisseur des nouvelles écritures. */
  readonly provider: DocumentStorageProvider
  store(location: DocumentStorageLocation, bytes: Uint8Array): Promise<DocumentStorageStoreResult>
  /**
   * Compensation best-effort après échec de rattachement ; ne jette jamais pour un objet absent.
   * `provider` : fournisseur qui détient l'objet (défaut : celui de l'adaptateur).
   */
  destroy(storageKey: string, provider?: DocumentStorageProvider): Promise<void>
  /**
   * Lien signé bref, utilisé uniquement côté serveur par le proxy ; jamais journalisé ni renvoyé.
   * `provider` : valeur enregistrée sur la version lue (défaut : celui de l'adaptateur).
   */
  createSignedUrl(storageKey: string, expiresAt: Date, provider?: DocumentStorageProvider): Promise<string>
}

const FOLDER_PREFIX_ENV = "VEHICLE_DOCUMENT_CLOUDINARY_FOLDER_PREFIX"
const SEGMENT = /^[A-Za-z0-9_-]{1,64}$/

export function buildDocumentStorageKey(location: DocumentStorageLocation, env: NodeJS.ProcessEnv = process.env): string {
  const prefix = (env[FOLDER_PREFIX_ENV] ?? "planificator").trim()
  for (const [name, value] of Object.entries({ prefix, companyId: location.companyId, truckId: location.truckId, documentId: location.documentId, versionId: location.versionId })) {
    if (!SEGMENT.test(value)) throw new Error(`VEHICLE_DOCUMENT_STORAGE_SEGMENT_INVALID:${name}`)
  }
  if (!/^[0-9a-f]{64}$/.test(location.sha256)) throw new Error("VEHICLE_DOCUMENT_STORAGE_SHA_INVALID")
  const ext = location.extension.replace(/^\./, "").toLowerCase()
  if (!/^[a-z0-9]{1,8}$/.test(ext)) throw new Error("VEHICLE_DOCUMENT_STORAGE_EXT_INVALID")
  return `${prefix}/${location.companyId}/vehicles/${location.truckId}/documents/${location.documentId}/${location.versionId}-${location.sha256.slice(0, 16)}.${ext}`
}

/** Code 503 renvoyé si ni le triplet CLOUDINARY_* ni CLOUDINARY_URL ne sont disponibles ; aucun octet envoyé. */
export const DOCUMENT_STORAGE_NOT_CONFIGURED = "DOCUMENT_STORAGE_NOT_CONFIGURED"

export class CloudinaryDocumentStorageAdapter implements DocumentStoragePort {
  readonly provider = "cloudinary" as const

  async store(location: DocumentStorageLocation, bytes: Uint8Array): Promise<DocumentStorageStoreResult> {
    ensureCloudinaryConfigured(DOCUMENT_STORAGE_NOT_CONFIGURED)
    const storageKey = buildDocumentStorageKey(location)
    const folder = storageKey.slice(0, storageKey.lastIndexOf("/"))
    const publicId = storageKey.slice(storageKey.lastIndexOf("/") + 1)
    return new Promise<DocumentStorageStoreResult>((resolve, reject) => {
      cloudinary.uploader.upload_stream(
        { folder, public_id: publicId, resource_type: "raw", type: "authenticated", overwrite: false, unique_filename: false, use_filename: false },
        (error, result) => {
          if (error) {
            if (isCloudinaryStorageCollisionError(error)) return resolve({ storageKey, created: false })
            console.error("[vehicle-documents][storage] upload failed", { httpCode: isCloudinaryUploadApiError(error) ? error.http_code : null })
            return reject(new Error("DOCUMENT_STORAGE_FAILED"))
          }
          if (!result || typeof result !== "object") return reject(new Error("DOCUMENT_STORAGE_FAILED"))
          if (isCloudinaryExistingAssetResponse(result)) return resolve({ storageKey, created: false })
          const publicIdReturned = String((result as { public_id?: string }).public_id ?? "")
          if (publicIdReturned !== storageKey) {
            console.error("[vehicle-documents][storage] unexpected public id")
            return reject(new Error("DOCUMENT_STORAGE_FAILED"))
          }
          resolve({ storageKey, created: true })
        },
      ).end(Buffer.from(bytes))
    })
  }

  async destroy(storageKey: string): Promise<void> {
    ensureCloudinaryConfigured(DOCUMENT_STORAGE_NOT_CONFIGURED)
    try {
      const result = await cloudinary.uploader.destroy(storageKey, { resource_type: "raw", type: "authenticated" })
      if (result.result === "ok" || result.result === "not found") return
    } catch {
      /* journalisé ci-dessous sans URL ni secret */
    }
    console.error("[vehicle-documents][storage] compensation failed", { storageKey })
    throw new Error("DOCUMENT_STORAGE_COMPENSATION_FAILED")
  }

  async createSignedUrl(storageKey: string, expiresAt: Date): Promise<string> {
    ensureCloudinaryConfigured(DOCUMENT_STORAGE_NOT_CONFIGURED)
    try {
      return cloudinary.utils.private_download_url(storageKey, "", {
        resource_type: "raw", type: "authenticated", expires_at: Math.floor(expiresAt.getTime() / 1000), attachment: false,
      })
    } catch {
      throw new Error("DOCUMENT_STORAGE_SIGN_FAILED")
    }
  }
}

export const cloudinaryDocumentStorage: DocumentStoragePort = new CloudinaryDocumentStorageAdapter()

/**
 * Pièces véhicule chez OVH (conteneur privé, compatible S3). Même clé déterministe que Cloudinary
 * (`buildDocumentStorageKey`), écriture sans écrasement (`If-None-Match: *`), lecture par lien pré-signé bref.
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

/**
 * Adaptateur par défaut des routes : écrit chez le fournisseur choisi par FILE_STORAGE_PROVIDER, lit et supprime
 * chez celui enregistré sur la version (les pièces stockées chez Cloudinary restent lisibles).
 */
export class SwitchingDocumentStorage implements DocumentStoragePort {
  constructor(
    private readonly cloudinary: DocumentStoragePort = cloudinaryDocumentStorage,
    private readonly s3: DocumentStoragePort = new S3DocumentStorageAdapter(),
    private readonly writeProvider: () => FileStorageProvider = () => getFileStorageProvider(),
  ) {}

  get provider(): DocumentStorageProvider {
    return this.writeProvider() === "ovh" ? "ovh-s3" : "cloudinary"
  }

  private adapter(provider: DocumentStorageProvider): DocumentStoragePort {
    return provider === "ovh-s3" ? this.s3 : this.cloudinary
  }

  store(location: DocumentStorageLocation, bytes: Uint8Array): Promise<DocumentStorageStoreResult> {
    return this.adapter(this.provider).store(location, bytes)
  }

  destroy(storageKey: string, provider: DocumentStorageProvider = this.provider): Promise<void> {
    return this.adapter(provider).destroy(storageKey)
  }

  createSignedUrl(storageKey: string, expiresAt: Date, provider: DocumentStorageProvider = this.provider): Promise<string> {
    return this.adapter(provider).createSignedUrl(storageKey, expiresAt)
  }
}

export const defaultDocumentStorage: DocumentStoragePort = new SwitchingDocumentStorage()
