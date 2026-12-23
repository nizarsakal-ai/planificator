/**
 * Documents RH chez OVH Object Storage (privé, compatible S3) — 18/12/2026.
 * Même contrat que le Drive privé : identifiant alloué ici, octets écrits une seule fois.
 * L'effacement ne sert qu'à la suppression d'un document jamais publié et au nettoyage des fichiers sans fiche (deletion).
 * Le seau est privé : aucune autorisation de partage n'existe à contrôler (checkPrivate est sans objet).
 * Le coffre d'une société passe chez OVH quand sa ligne `hr_document_stores` porte le compte OVH_HR_STORE.
 */
import { randomUUID } from "node:crypto"
import type { ObjectStorage } from "@/lib/storage/object-storage"
import type { PrivateDrive } from "./drive"
import { HrError, KIND_MIME, MAX_PDF_BYTES, type DocumentKind } from "./domain"

/** Marqueur du coffre OVH, à la place d'un compte Google et d'une génération de connexion. */
export const OVH_HR_STORE = "ovh-s3"
export const ovhHrKey = (fileId: string) => {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(fileId)) throw new HrError("INVALID_INPUT")
  return `hr-documents/${fileId}`
}

export class OvhPrivateDrive implements PrivateDrive {
  constructor(private readonly storage: ObjectStorage) {}
  async allocate() { return `ovh_${randomUUID().replace(/-/g, "")}` }
  async checkPrivate() { /* seau privé : rien à vérifier */ }
  async createRoot() { /* pas de dossier racine chez OVH */ }
  async put(id: string, _rootId: string, bytes: Uint8Array, kind: DocumentKind = "pdf") {
    const key = ovhHrKey(id)
    const { created } = await this.storage.put(key, bytes, { contentType: KIND_MIME[kind], ifNoneMatch: true })
    if (!created) {
      // Reprise d'un envoi : l'objet existe déjà, il doit être identique (jamais écrasé).
      const existing = await this.storage.head(key)
      if (!existing || existing.contentLength !== bytes.length) throw new HrError("CONFLICT", 409)
    }
  }
  async read(id: string) {
    const object = await this.storage.get(ovhHrKey(id))
    if (!object) throw new HrError("NOT_FOUND", 404)
    if (object.body.length > MAX_PDF_BYTES) throw new HrError("INVALID_PDF")
    return new Uint8Array(object.body)
  }
  async erase(id: string) { await this.storage.delete(ovhHrKey(id)) }
}
