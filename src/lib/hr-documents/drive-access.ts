/**
 * Accès au Google Drive privé des documents RH d'une société (jeton de transport seulement).
 * Extrait de runtime.ts (sans changement de règle) pour être partagé avec la purge RGPD des titres de séjour,
 * qui tourne sans session utilisateur. Le jeton n'est jamais journalisé ni renvoyé au navigateur.
 */
import type { PrismaClient } from "@prisma/client"
import { getValidDriveAccessToken, type DriveConnectionDb } from "@/lib/worksite-photos/drive/drive-connection.client"
import { digest, HrError } from "./domain"

export type HrDriveAccess = { token: string; generation: string; accountEmail: string }

export async function resolveHrDriveAccess(db: PrismaClient, companyId: string, env: NodeJS.ProcessEnv = process.env): Promise<HrDriveAccess> {
  // Reuse only the transport credential, never Photos rootFolderId, events, purges or authorization.
  // Explicit account bindings: no production identity is hardcoded in the repository.
  let bindings: unknown
  try { bindings = JSON.parse(env.HR_DOCUMENT_DRIVE_ACCOUNTS ?? "{}") } catch { throw new HrError("STORAGE_NOT_READY", 409, "variable_comptes_invalide") }
  if (!bindings || typeof bindings !== "object" || Array.isArray(bindings)) throw new HrError("STORAGE_NOT_READY", 409, "variable_comptes_invalide")
  const expected = (bindings as Record<string, unknown>)[companyId]
  if (typeof expected !== "string" || !expected.includes("@")) throw new HrError("STORAGE_NOT_READY", 409, "entree_entreprise_absente")
  const connection = await db.worksitePhotoDriveConnection.findUnique({ where: { companyId } })
  if(!connection||connection.status!=="ACTIVE")throw new HrError("STORAGE_NOT_READY",409,"connexion_drive_non_active")
  if (connection.accountEmail.toLowerCase() !== expected.toLowerCase()) throw new HrError("STORAGE_NOT_READY", 409, "compte_drive_different")
  const generation = digest(connection.refreshToken)
  // Pin the generation for refresh: a Photos reconnection to another account cannot leak its token into RH.
  const adapter: DriveConnectionDb = { worksitePhotoDriveConnection: {
    findUnique: async () => {
      const current = await db.worksitePhotoDriveConnection.findUnique({ where: { companyId } })
      return current && current.accountEmail === connection.accountEmail && current.refreshToken === connection.refreshToken ? current : null
    },
    update: async () => { throw new HrError("FORBIDDEN", 403) }, upsert: async () => { throw new HrError("FORBIDDEN", 403) },
    updateMany: async (args) => db.worksitePhotoDriveConnection.updateMany(args),
  } }
  const token = await getValidDriveAccessToken(companyId, { db: adapter })
  return { token, generation, accountEmail: expected.toLowerCase() }
}
