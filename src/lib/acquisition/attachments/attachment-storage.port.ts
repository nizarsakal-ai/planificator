import type {
  AttachmentStorageDestroyInput,
  AttachmentStorageInput,
  AttachmentStorageResult,
} from "@/lib/acquisition/attachments/attachment.types"

type VerifyExistingInput = Omit<AttachmentStorageInput, "buffer"> & {
  storagePublicId: string
  sha256: string
  sizeBytes: number
}

export interface AttachmentStoragePort {
  store(input: AttachmentStorageInput): Promise<AttachmentStorageResult>
  destroy(input: AttachmentStorageDestroyInput): Promise<void>
  /** Confirme l’identité, la taille et le SHA-256 d’un objet privé existant. */
  verifyExisting?(input: VerifyExistingInput): Promise<{ storageUrl: string } | null>
}
