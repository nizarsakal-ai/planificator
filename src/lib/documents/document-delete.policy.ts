import { isLegacyFileUrl } from "@/lib/storage/legacy-files"

/** PLAN-ACQ-005D — Politique destroy Cloudinary à la suppression Document. */
export function shouldDestroyCloudinaryOnDocumentDelete(doc: {
  sourceAcquisitionAttachmentId: string | null
  url: string | null
}): boolean {
  if (doc.sourceAcquisitionAttachmentId) return false
  return Boolean(doc.url?.includes("cloudinary.com"))
}

/** Document téléversé chez OVH (chemin /api/fichiers/…) : l'objet est supprimé avec le document. */
export function shouldDeleteObjectStorageOnDocumentDelete(doc: {
  sourceAcquisitionAttachmentId: string | null
  url: string | null
}): boolean {
  if (doc.sourceAcquisitionAttachmentId) return false
  return isLegacyFileUrl(doc.url)
}
