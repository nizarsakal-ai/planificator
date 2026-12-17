/**
 * Recopie unique du coffre RH d'une société, du Google Drive privé vers OVH (18/12/2026).
 * - Chaque document est relu sur le Drive avec vérification de son empreinte, puis écrit chez OVH sous le MÊME identifiant :
 *   aucune ligne de document n'est modifiée. Un document déjà présent chez OVH (même taille) n'est pas recopié.
 * - Par lots courts (durée d'une requête). Quand tout est copié sans échec, le coffre bascule chez OVH ; le Drive n'est
 *   plus lu ensuite et ses fichiers restent en place (rien n'est supprimé).
 */
import { randomUUID } from "node:crypto"
import type { PrismaClient } from "@prisma/client"
import type { ObjectStorage } from "@/lib/storage/object-storage"
import { verifiedDownload, type PrivateDrive } from "./drive"
import { detectKind, KIND_MIME } from "./domain"
import { OVH_HR_STORE, ovhHrKey } from "./ovh-drive"

/** Statuts dont le fichier est complet sur le Drive (un envoi interrompu n'a rien à recopier). */
const WITH_FILE = ["RECEIVED", "READY", "REVIEWED", "PUBLISHED", "BLOCKED"]
export const MIGRATION_BATCH = 6

type Db = Pick<PrismaClient, "hrDocument" | "hrDocumentStore" | "hrDocumentStoreEvent" | "$transaction">
export type MigrationState = { mode: "NONE" | "GOOGLE" | "OVH"; total: number }
export type BatchResult = { copied: number; already: number; failed: number; remaining: number; switched: boolean; mode: "GOOGLE" | "OVH" }

export async function migrationState(db: Db, companyId: string): Promise<MigrationState> {
  const store = await db.hrDocumentStore.findUnique({ where: { companyId }, select: { accountEmail: true } })
  const total = await db.hrDocument.count({ where: { companyId, status: { in: WITH_FILE } } })
  return { mode: !store ? "NONE" : store.accountEmail === OVH_HR_STORE ? "OVH" : "GOOGLE", total }
}

/**
 * Un lot : on parcourt les documents par identifiant après `after` ; chacun est vérifié chez OVH, recopié s'il manque.
 * `remaining` = documents non encore parcourus. La bascule n'a lieu qu'après un passage complet sans échec.
 */
export async function migrateBatch(db: Db, input: {
  companyId: string; actorId: string; after?: string; failedSoFar: number
  google: () => Promise<PrivateDrive>; storage: ObjectStorage
}): Promise<BatchResult & { next: string | null }> {
  const store = await db.hrDocumentStore.findUnique({ where: { companyId: input.companyId } })
  if (!store) throw new Error("STORAGE_ABSENT")
  if (store.accountEmail === OVH_HR_STORE) return { copied: 0, already: 0, failed: 0, remaining: 0, switched: false, mode: "OVH", next: null }
  const docs = await db.hrDocument.findMany({
    where: { companyId: input.companyId, status: { in: WITH_FILE }, ...(input.after ? { id: { gt: input.after } } : {}) },
    select: { id: true, driveFileId: true, rootId: true, sha256: true, size: true },
    orderBy: { id: "asc" }, take: MIGRATION_BATCH,
  })
  let drive: PrivateDrive | null = null
  let copied = 0, already = 0, failed = 0
  for (const doc of docs) {
    const key = ovhHrKey(doc.driveFileId)
    try {
      const head = await input.storage.head(key)
      if (head && head.contentLength === doc.size) { already++; continue }
      drive ??= await input.google()
      const bytes = await verifiedDownload(drive, doc)
      const kind = detectKind(bytes) ?? "pdf"
      await input.storage.put(key, bytes, { contentType: KIND_MIME[kind] })
      const check = await input.storage.head(key)
      if (!check || check.contentLength !== doc.size) throw new Error("SIZE_MISMATCH")
      copied++
    } catch (error) {
      failed++
      console.error("[hr-documents] recopie OVH en échec", { name: error instanceof Error ? error.name : typeof error })
    }
  }
  const next = docs.length === MIGRATION_BATCH ? docs[docs.length - 1].id : null
  const remaining = next ? await db.hrDocument.count({ where: { companyId: input.companyId, status: { in: WITH_FILE }, id: { gt: next } } }) : 0
  let switched = false
  if (!next && input.failedSoFar + failed === 0) {
    await db.$transaction(async (tx) => {
      await tx.hrDocumentStore.update({ where: { companyId: input.companyId }, data: { accountEmail: OVH_HR_STORE, connectionGeneration: OVH_HR_STORE } })
      await tx.hrDocumentStoreEvent.create({ data: { id: randomUUID(), companyId: input.companyId, actorId: input.actorId, action: "MIGRATED_TO_OVH", generation: OVH_HR_STORE } })
    })
    switched = true
  }
  return { copied, already, failed, remaining, switched, mode: switched ? "OVH" : "GOOGLE", next }
}
