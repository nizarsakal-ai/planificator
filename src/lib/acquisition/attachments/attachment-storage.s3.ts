/**
 * Pièces jointes Acquisition chez OVH (conteneur privé) et aiguillage Cloudinary / OVH.
 *
 * - Écriture : selon FILE_STORAGE_PROVIDER (Cloudinary par défaut).
 * - Suppression et vérification : selon la référence enregistrée (`ovh-s3:` → OVH, sinon Cloudinary), pour que les
 *   pièces jointes déjà stockées chez Cloudinary restent gérées par Cloudinary.
 *
 * Clé OVH : companies/{companyId}/acquisition/{messageId}/{attachmentId}/{nom généré}, référence `ovh-s3:<clé>`
 * enregistrée dans storagePublicId (et storageUrl, qui n'est jamais servi tel quel).
 */
import { createHash } from "node:crypto"
import {
  cloudinaryAttachmentStorage,
  type AttachmentStoragePort,
} from "@/lib/acquisition/attachments/attachment-storage.port"
import type {
  AttachmentStorageDestroyInput,
  AttachmentStorageInput,
  AttachmentStorageResult,
} from "@/lib/acquisition/attachments/attachment.types"
import {
  getFileStorageProvider,
  getObjectStorage,
  parseObjectStorageRef,
  toObjectStorageRef,
  type ObjectStorage,
} from "@/lib/storage/object-storage"

type VerifyExistingInput = Parameters<NonNullable<AttachmentStoragePort["verifyExisting"]>>[0]

const SEGMENT = /^[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)?$/
const MAX_VERIFY_BYTES = 10 * 1024 * 1024

export function buildAcquisitionAttachmentObjectKey(input: Pick<
  AttachmentStorageInput, "companyId" | "acquisitionMessageId" | "attachmentId" | "generatedFilename"
>): string {
  const { companyId, acquisitionMessageId, attachmentId, generatedFilename } = input
  if (![companyId, acquisitionMessageId, attachmentId, generatedFilename].every(value => SEGMENT.test(value))) {
    throw new Error("ATTACHMENT_STORAGE_KEY_INVALID")
  }
  return `companies/${companyId}/acquisition/${acquisitionMessageId}/${attachmentId}/${generatedFilename}`
}

export class S3AttachmentStorageAdapter implements AttachmentStoragePort {
  constructor(private readonly storage: () => ObjectStorage = getObjectStorage) {}

  async store(input: AttachmentStorageInput): Promise<AttachmentStorageResult> {
    const key = buildAcquisitionAttachmentObjectKey(input)
    const ref = toObjectStorageRef(key)
    let created: boolean
    try {
      ({ created } = await this.storage().put(key, input.buffer, { contentType: input.mimeType, ifNoneMatch: true }))
    } catch {
      throw new Error("ATTACHMENT_STORAGE_FAILED")
    }
    return created ? { created: true, storagePublicId: ref, storageUrl: ref } : { created: false, storagePublicId: ref }
  }

  /** Objet déjà présent (collision) : rattaché seulement si sa taille et son SHA-256 sont exactement ceux attendus. */
  async verifyExisting(input: VerifyExistingInput): Promise<{ storageUrl: string } | null> {
    try {
      const key = buildAcquisitionAttachmentObjectKey(input)
      if (input.storagePublicId !== toObjectStorageRef(key)) return null
      if (!Number.isSafeInteger(input.sizeBytes) || input.sizeBytes < 1 || input.sizeBytes > MAX_VERIFY_BYTES) return null
      const head = await this.storage().head(key)
      if (!head || head.contentLength !== input.sizeBytes) return null
      const object = await this.storage().get(key)
      if (!object || object.body.byteLength !== input.sizeBytes) return null
      const sha256 = createHash("sha256").update(object.body).digest("hex")
      return sha256 === input.sha256 ? { storageUrl: input.storagePublicId } : null
    } catch {
      return null
    }
  }

  async destroy(input: AttachmentStorageDestroyInput): Promise<void> {
    const key = parseObjectStorageRef(input.storagePublicId)
    if (!key) throw new Error("ATTACHMENT_COMPENSATION_FAILED")
    try {
      await this.storage().delete(key)
    } catch {
      throw new Error("ATTACHMENT_COMPENSATION_FAILED")
    }
  }
}

/** Écrit chez le fournisseur choisi ; supprime et vérifie chez celui qui détient l'objet. */
export class SwitchingAttachmentStorage implements AttachmentStoragePort {
  constructor(
    private readonly cloudinary: AttachmentStoragePort = cloudinaryAttachmentStorage,
    private readonly s3: AttachmentStoragePort = new S3AttachmentStorageAdapter(),
    private readonly provider: () => "cloudinary" | "ovh" = () => getFileStorageProvider(),
  ) {}

  store(input: AttachmentStorageInput): Promise<AttachmentStorageResult> {
    return (this.provider() === "ovh" ? this.s3 : this.cloudinary).store(input)
  }

  async verifyExisting(input: VerifyExistingInput): Promise<{ storageUrl: string } | null> {
    const target = parseObjectStorageRef(input.storagePublicId) ? this.s3 : this.cloudinary
    return target.verifyExisting ? target.verifyExisting(input) : null
  }

  destroy(input: AttachmentStorageDestroyInput): Promise<void> {
    return (parseObjectStorageRef(input.storagePublicId) ? this.s3 : this.cloudinary).destroy(input)
  }
}

export const defaultAttachmentStorage: AttachmentStoragePort = new SwitchingAttachmentStorage()
