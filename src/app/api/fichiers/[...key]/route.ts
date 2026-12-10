import { auth } from "@/auth"
import { prisma } from "@/lib/prisma"
import { serveLegacyFile } from "@/lib/storage/fichiers-access"
import { getObjectStorage } from "@/lib/storage/object-storage"

/** Fichiers OVH privés (documents de chantier, signatures, photos de profil, justificatifs) : voir fichiers-access.ts. */
export const dynamic = "force-dynamic"

export async function GET(request: Request, context: { params: Promise<{ key: string[] }> }) {
  const { key } = await context.params
  return serveLegacyFile(request, key, { auth, db: prisma, storage: getObjectStorage })
}
