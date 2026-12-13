import type { AttachmentUrlSignerPort } from "@/lib/acquisition/access/attachment-access.port"
import type { CreateSignedUrlInput, SignedUrlResult } from "@/lib/acquisition/access/attachment-access.types"
import { getObjectStorage, parseObjectStorageRef, type ObjectStorage } from "@/lib/storage/object-storage"

/** Référence qui ne désigne pas un objet OVH (ancien hébergement abandonné) : fichier indisponible. */
export const ATTACHMENT_FILE_UNAVAILABLE = "ATTACHMENT_FILE_UNAVAILABLE"

/** Lien signé OVH (S3 pré-signé, conteneur privé) pour une référence `ovh-s3:<clé>` — aucune URL journalisée. */
export class S3AttachmentUrlSigner implements AttachmentUrlSignerPort {
  constructor(private readonly storage: () => ObjectStorage = getObjectStorage) {}

  async createSignedUrl(input: CreateSignedUrlInput): Promise<SignedUrlResult> {
    const key = parseObjectStorageRef(input.storagePublicId)
    if (!key) throw new Error(ATTACHMENT_FILE_UNAVAILABLE)
    const seconds = Math.max(1, Math.ceil((input.expiresAt.getTime() - Date.now()) / 1000))
    try {
      return { url: await this.storage().signedGetUrl(key, seconds) }
    } catch {
      throw new Error("ATTACHMENT_ACCESS_SIGN_FAILED")
    }
  }
}

export const defaultAttachmentUrlSigner: AttachmentUrlSignerPort = new S3AttachmentUrlSigner()
