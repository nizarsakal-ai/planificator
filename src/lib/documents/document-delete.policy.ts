import { isLegacyFileUrl } from "@/lib/storage/legacy-files"

/** Document téléversé chez OVH (chemin /api/fichiers/…) : l'objet est supprimé avec le document. */
export function shouldDeleteObjectStorageOnDocumentDelete(doc: {
  sourceAcquisitionAttachmentId: string | null
  url: string | null
}): boolean {
  if (doc.sourceAcquisitionAttachmentId) return false
  return isLegacyFileUrl(doc.url)
}
