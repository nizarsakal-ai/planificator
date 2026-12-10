import { v2 as cloudinary } from "cloudinary"
import type { AttachmentUrlSignerPort } from "@/lib/acquisition/access/attachment-access.port"
import type { CreateSignedUrlInput, SignedUrlResult } from "@/lib/acquisition/access/attachment-access.types"
import { getObjectStorage, parseObjectStorageRef, type ObjectStorage } from "@/lib/storage/object-storage"

/** Signature Cloudinary authenticated/raw — aucune URL journalisée. */
export class CloudinaryAttachmentUrlSigner implements AttachmentUrlSignerPort {
  async createSignedUrl(input: CreateSignedUrlInput): Promise<SignedUrlResult> {
    const expiresAtUnix = Math.floor(input.expiresAt.getTime() / 1000)
    try {
      const url = cloudinary.utils.private_download_url(
        input.storagePublicId,
        "",
        {
          resource_type: "raw",
          type: "authenticated",
          expires_at: expiresAtUnix,
          attachment: false,
        }
      )
      return { url }
    } catch {
      throw new Error("ATTACHMENT_ACCESS_SIGN_FAILED")
    }
  }
}

/** Lien signé OVH (S3 pré-signé, conteneur privé) pour une référence `ovh-s3:<clé>` — aucune URL journalisée. */
export class S3AttachmentUrlSigner implements AttachmentUrlSignerPort {
  constructor(private readonly storage: () => ObjectStorage = getObjectStorage) {}

  async createSignedUrl(input: CreateSignedUrlInput): Promise<SignedUrlResult> {
    const key = parseObjectStorageRef(input.storagePublicId)
    if (!key) throw new Error("ATTACHMENT_ACCESS_SIGN_FAILED")
    const seconds = Math.max(1, Math.ceil((input.expiresAt.getTime() - Date.now()) / 1000))
    try {
      return { url: await this.storage().signedGetUrl(key, seconds) }
    } catch {
      throw new Error("ATTACHMENT_ACCESS_SIGN_FAILED")
    }
  }
}

/**
 * Lecture selon la référence enregistrée : `ovh-s3:` → OVH, sinon Cloudinary. Les pièces jointes stockées avant
 * le passage à OVH restent donc lisibles, quel que soit FILE_STORAGE_PROVIDER.
 */
export class SwitchingAttachmentUrlSigner implements AttachmentUrlSignerPort {
  constructor(
    private readonly cloudinarySigner: AttachmentUrlSignerPort = new CloudinaryAttachmentUrlSigner(),
    private readonly s3Signer: AttachmentUrlSignerPort = new S3AttachmentUrlSigner(),
  ) {}

  createSignedUrl(input: CreateSignedUrlInput): Promise<SignedUrlResult> {
    return (parseObjectStorageRef(input.storagePublicId) ? this.s3Signer : this.cloudinarySigner).createSignedUrl(input)
  }
}

export const cloudinaryAttachmentUrlSigner = new CloudinaryAttachmentUrlSigner()

export const defaultAttachmentUrlSigner: AttachmentUrlSignerPort = new SwitchingAttachmentUrlSigner(cloudinaryAttachmentUrlSigner)
