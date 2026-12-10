/**
 * Copie Cloudinary → OVH : pour chaque enregistrement, où lire, où écrire, quoi vérifier et quoi enregistrer.
 *
 * Les clés OVH sont exactement celles des nouvelles écritures (PR #361), mais DÉTERMINISTES (dérivées de
 * l'identifiant de l'enregistrement, jamais d'un uuid aléatoire) : un passage relancé retombe sur la même clé.
 * - documents, signatures, photos, justificatifs : companies/<société>/<type>/[<chantier>/]<id>.<ext> → /api/fichiers/<clé>
 * - pièces jointes Acquisition : companies/<société>/acquisition/<message>/<pièce>/<pièce>-<sha16>.<ext> → ovh-s3:<clé>
 * - pièces véhicule : même clé que chez Cloudinary (déjà déterministe) ; seul storageProvider passe à 'ovh-s3'
 * - sources d'import : même clé que chez Cloudinary ; storageId devient ovh-s3:<clé>
 */
import { buildAcquisitionAttachmentObjectKey } from "@/lib/acquisition/attachments/attachment-storage.s3"
import { extensionFromFilename, generateStorageFilename } from "@/lib/acquisition/attachments/attachment-policy"
import { buildLegacyFileKey, contentTypeFromFilename, legacyFileExtension, legacyFileUrl } from "../legacy-files"
import { isSafeObjectKey, OVH_S3_REF_PREFIX, toObjectStorageRef } from "../object-storage"
import { BackfillError, type BackfillRecord, type BackfillSourceRef, type BackfillUpdate } from "./types"

/** Plafond par fichier (les pièces les plus lourdes de l'application sont bien en dessous). */
export const BACKFILL_MAX_FILE_BYTES = 30 * 1024 * 1024
const IMPORT_MAX_BYTES = 4 * 1024 * 1024

export interface BackfillPlan {
  source: BackfillSourceRef
  key: string
  contentType: string
  maxBytes: number
  expectedSize: number | null
  expectedSha256: string | null
  /** Mise à jour gardée à appliquer une fois l'objet OVH vérifié. */
  update: BackfillUpdate
}

const CLOUDINARY_PUBLIC_URL = /^https?:\/\/res\.cloudinary\.com\/[^/?#]+\/(?:image|raw|video)\/upload\//
const SHA256 = /^[0-9a-f]{64}$/
const IMPORT_SOURCE_ID = /^vehicle-imports\/[a-f0-9]{24}\/[a-f0-9]{24}\/[a-z0-9-]{36}$/

export function isCloudinaryPublicUrl(url: string | null | undefined): url is string {
  return Boolean(url && CLOUDINARY_PUBLIC_URL.test(url))
}

/** Extension du dernier segment d'une adresse Cloudinary (ex. « .pdf », « .jpg »), sinon `null`. */
function extensionFromUrl(url: string): string | null {
  const path = url.split(/[?#]/)[0]
  const last = path.slice(path.lastIndexOf("/") + 1).toLowerCase()
  return last.match(/\.([a-z0-9]{1,8})$/)?.[1] ?? null
}

function legacyExtension(url: string, name?: string | null, mimeType?: string | null): string {
  const fromName = name?.toLowerCase().match(/\.([a-z0-9]{1,8})$/)?.[1]
  return fromName ?? extensionFromUrl(url) ?? legacyFileExtension(null, mimeType)
}

function safeKey(build: () => string): string {
  let key: string
  try { key = build() } catch { throw new BackfillError("KEY_INVALID") }
  if (!isSafeObjectKey(key)) throw new BackfillError("KEY_INVALID")
  return key
}

export function planRelocation(record: BackfillRecord, sha256OfBytes?: string): BackfillPlan {
  switch (record.category) {
    case "documents":
    case "signatures":
    case "avatars":
    case "receipts": {
      if (!isCloudinaryPublicUrl(record.url)) throw new BackfillError("UNSUPPORTED_REFERENCE")
      const name = record.category === "documents" ? record.name : null
      const mimeType = record.category === "documents" ? record.mimeType : null
      const extension = legacyExtension(record.url, name, mimeType)
      const key = safeKey(() => buildLegacyFileKey({
        companyId: record.companyId,
        kind: record.category,
        worksiteId: record.category === "documents" ? record.worksiteId : null,
        extension,
        id: record.id,
      }))
      const recorded = mimeType && mimeType !== "application/octet-stream" ? mimeType : null
      return {
        source: { kind: "public-url", url: record.url },
        key,
        contentType: recorded ?? contentTypeFromFilename(key),
        maxBytes: BACKFILL_MAX_FILE_BYTES,
        expectedSize: null,
        expectedSha256: null,
        update: { category: record.category, id: record.id, oldUrl: record.url, newUrl: legacyFileUrl(key) },
      }
    }
    case "acquisition": {
      if (!record.storagePublicId || record.storagePublicId.startsWith(OVH_S3_REF_PREFIX)) {
        throw new BackfillError("UNSUPPORTED_REFERENCE")
      }
      const recordedSha = record.sha256 && SHA256.test(record.sha256) ? record.sha256 : null
      const sha = recordedSha ?? sha256OfBytes
      if (!sha) throw new BackfillError("KEY_INVALID")
      const key = safeKey(() => buildAcquisitionAttachmentObjectKey({
        companyId: record.companyId,
        acquisitionMessageId: record.acquisitionMessageId,
        attachmentId: record.id,
        generatedFilename: generateStorageFilename(record.id, sha, extensionFromFilename(record.filename).toLowerCase()),
      }))
      const ref = toObjectStorageRef(key)
      return {
        source: { kind: "private-raw", publicId: record.storagePublicId },
        key,
        contentType: record.mimeType || "application/octet-stream",
        maxBytes: BACKFILL_MAX_FILE_BYTES,
        expectedSize: record.sizeBytes > 0 ? record.sizeBytes : null,
        expectedSha256: recordedSha,
        update: { category: "acquisition", id: record.id, oldPublicId: record.storagePublicId, newRef: ref },
      }
    }
    case "vehicle-documents": {
      const key = safeKey(() => record.storageKey)
      return {
        source: { kind: "private-raw", publicId: record.storageKey },
        key,
        contentType: "application/octet-stream",
        maxBytes: BACKFILL_MAX_FILE_BYTES,
        expectedSize: record.sizeBytes,
        expectedSha256: record.sha256,
        update: { category: "vehicle-documents", id: record.id, storageKey: record.storageKey },
      }
    }
    case "vehicle-imports": {
      if (!IMPORT_SOURCE_ID.test(record.storageId)) throw new BackfillError("UNSUPPORTED_REFERENCE")
      const key = safeKey(() => record.storageId)
      return {
        source: { kind: "private-raw", publicId: record.storageId },
        key,
        contentType: "application/octet-stream",
        maxBytes: IMPORT_MAX_BYTES,
        expectedSize: null,
        expectedSha256: SHA256.test(record.sourceHash) ? record.sourceHash : null,
        update: {
          category: "vehicle-imports",
          id: record.id,
          oldStorageId: record.storageId,
          newStorageId: toObjectStorageRef(key),
        },
      }
    }
  }
}

/** La clé Acquisition dépend du SHA-256 : sans empreinte enregistrée, elle n'est connue qu'après téléchargement. */
export function planNeedsBytes(record: BackfillRecord): boolean {
  return record.category === "acquisition" && !(record.sha256 && SHA256.test(record.sha256))
}
