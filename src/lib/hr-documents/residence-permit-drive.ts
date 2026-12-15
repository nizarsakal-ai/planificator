/**
 * Effacement d'un fichier « titre de séjour » sur le Google Drive privé RH de sa société, pour la purge RGPD
 * (residence-permit-retention.ts). Séparé de l'adaptateur RH courant, qui n'expose volontairement aucune suppression.
 *
 * Règles (sinon « KEEP » : on garde le fichier ET la ligne, rien n'est perdu) :
 * - le compte Drive doit être celui de la société (HR_DOCUMENT_DRIVE_ACCOUNTS), connecté, et de la même génération que
 *   le coffre RH enregistré (`hr_document_stores`) : jamais le Drive d'un autre compte ;
 * - le dossier RH du document doit être lisible (sinon un « introuvable » ne prouverait rien) ;
 * - le fichier doit être rangé dans ce dossier.
 * Un fichier déjà introuvable dans un dossier lisible est « ABSENT ». Aucun jeton ni identifiant n'est journalisé.
 */
import type { PrismaClient } from "@prisma/client"
import { DRIVE_FOLDER_MIME, fetchDriveApiClient, type DriveApiClient } from "@/lib/worksite-photos/drive/drive-api.client"
import { resolveHrDriveAccess, type HrDriveAccess } from "./drive-access"
import type { FileErasure, ResidencePermitFileEraser } from "./residence-permit-retention"

const notFound = (e: unknown) => typeof e === "object" && e !== null && (e as { code?: unknown }).code === "DRIVE_NOT_FOUND"

export function createDriveResidencePermitEraser(
  db: PrismaClient,
  api: DriveApiClient = fetchDriveApiClient,
  resolve: (db: PrismaClient, companyId: string) => Promise<HrDriveAccess> = resolveHrDriveAccess,
): ResidencePermitFileEraser {
  const tokens = new Map<string, Promise<string | null>>()
  const roots = new Map<string, Promise<boolean>>()
  const tokenFor = (companyId: string) => {
    let p = tokens.get(companyId)
    if (!p) {
      p = (async () => {
        try {
          const access = await resolve(db, companyId)
          const store = await db.hrDocumentStore.findUnique({ where: { companyId }, select: { connectionGeneration: true, accountEmail: true } })
          if (!store || store.connectionGeneration !== access.generation || store.accountEmail.toLowerCase() !== access.accountEmail) return null
          return access.token
        } catch { return null }
      })()
      tokens.set(companyId, p)
    }
    return p
  }
  const rootReadable = (token: string, companyId: string, rootId: string) => {
    const key = `${companyId}\u0000${rootId}`
    let p = roots.get(key)
    if (!p) {
      p = api.getFile(token, rootId).then((m) => !m.trashed && m.mimeType === DRIVE_FOLDER_MIME, () => false)
      roots.set(key, p)
    }
    return p
  }
  return async (companyId, rootId, fileId): Promise<FileErasure> => {
    const token = await tokenFor(companyId)
    if (!token || !(await rootReadable(token, companyId, rootId))) return "KEEP"
    try {
      const meta = await api.getFile(token, fileId)
      if (!meta.parents.includes(rootId)) return "KEEP"
    } catch (e) { return notFound(e) ? "ABSENT" : "KEEP" }
    try { await api.deleteFile(token, fileId); return "DELETED" } catch (e) { return notFound(e) ? "ABSENT" : "KEEP" }
  }
}
