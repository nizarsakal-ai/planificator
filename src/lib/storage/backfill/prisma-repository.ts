/**
 * Accès base de la copie Cloudinary → OVH (SQL brut via Prisma, aucune migration de données hors des lignes copiées).
 *
 * « Encore chez Cloudinary » :
 * - documents / signatures / photos / justificatifs : adresse https://res.cloudinary.com/… (les chemins /api/fichiers/…
 *   et les images en data: ne sont jamais concernés) ;
 * - pièces Acquisition : storagePublicId renseigné et sans préfixe `ovh-s3:` ;
 * - pièces véhicule : storageProvider = 'cloudinary' ;
 * - sources d'import : storageId de la forme `vehicle-imports/…` (ni `pending/…`, ni `ovh-s3:`).
 * Chaque mise à jour est UN UPDATE gardé par l'ancienne valeur (pièce Acquisition : une transaction qui garde le
 * Document de chantier rattaché aligné). Les colonnes updatedAt ne sont pas touchées : seul l'emplacement change.
 */
import type { PrismaClient } from "@prisma/client"
import { BackfillError, type BackfillCategory, type BackfillRecord, type BackfillRepository, type BackfillUpdate } from "./types"

type Db = Pick<PrismaClient, "$queryRaw" | "$executeRaw" | "$transaction">

const CLOUDINARY_URL_PATTERNS = ["https://res.cloudinary.com/%", "http://res.cloudinary.com/%"]
const OVH_REF_PATTERN = "ovh-s3:%"
const IMPORT_SOURCE_PATTERN = "vehicle-imports/%"

const toInt = (value: unknown) => (typeof value === "bigint" ? Number(value) : Number(value ?? 0))

function dbError(error: unknown): BackfillError {
  const meta = (error as { meta?: { code?: unknown } } | null)?.meta
  const text = `${String((error as { message?: unknown } | null)?.message ?? "")} ${String(meta?.code ?? "")}`
  // 23514 : contrôle ou déclencheur d'immuabilité qui refuse le changement (migration de relocalisation absente).
  return new BackfillError(text.includes("23514") ? "DB_GUARD_REJECTED" : "DB_UPDATE_FAILED")
}

export class PrismaBackfillRepository implements BackfillRepository {
  constructor(private readonly db: Db) {}

  async countRemaining(category: BackfillCategory): Promise<number> {
    const db = this.db
    let rows: { n: unknown }[]
    switch (category) {
      case "documents":
        rows = await db.$queryRaw`SELECT count(*) AS n FROM "documents" WHERE "url" LIKE ANY(${CLOUDINARY_URL_PATTERNS})`
        break
      case "signatures":
        rows = await db.$queryRaw`SELECT count(*) AS n FROM "signatures" WHERE "signatureUrl" LIKE ANY(${CLOUDINARY_URL_PATTERNS})`
        break
      case "avatars":
        rows = await db.$queryRaw`SELECT count(*) AS n FROM "employees" WHERE "avatarUrl" LIKE ANY(${CLOUDINARY_URL_PATTERNS})`
        break
      case "receipts":
        rows = await db.$queryRaw`SELECT count(*) AS n FROM "expense_reports" WHERE "receiptUrl" LIKE ANY(${CLOUDINARY_URL_PATTERNS})`
        break
      case "acquisition":
        rows = await db.$queryRaw`SELECT count(*) AS n FROM "acquisition_attachments"
          WHERE "storagePublicId" IS NOT NULL AND "storagePublicId" NOT LIKE ${OVH_REF_PATTERN}`
        break
      case "vehicle-documents":
        rows = await db.$queryRaw`SELECT count(*) AS n FROM "vehicle_document_versions" WHERE "storageProvider" = 'cloudinary'`
        break
      case "vehicle-imports":
        rows = await db.$queryRaw`SELECT count(*) AS n FROM "vehicle_address_imports" WHERE "storageId" LIKE ${IMPORT_SOURCE_PATTERN}`
        break
    }
    return toInt(rows[0]?.n)
  }

  async listBatch(category: BackfillCategory, limit: number): Promise<BackfillRecord[]> {
    const db = this.db
    const take = Math.max(0, Math.floor(limit))
    if (take === 0) return []
    switch (category) {
      case "documents": {
        const rows = await db.$queryRaw<{ id: string; companyId: string; worksiteId: string; url: string; name: string; mimeType: string | null }[]>`
          SELECT d."id", w."companyId", d."worksiteId", d."url", d."name", d."mimeType"
          FROM "documents" d JOIN "worksites" w ON w."id" = d."worksiteId"
          WHERE d."url" LIKE ANY(${CLOUDINARY_URL_PATTERNS})
          ORDER BY random() LIMIT ${take}`
        return rows.map(row => ({ category, ...row }))
      }
      case "signatures": {
        const rows = await db.$queryRaw<{ id: string; companyId: string; url: string }[]>`
          SELECT s."id", w."companyId", s."signatureUrl" AS "url"
          FROM "signatures" s JOIN "assignments" a ON a."id" = s."assignmentId" JOIN "worksites" w ON w."id" = a."worksiteId"
          WHERE s."signatureUrl" LIKE ANY(${CLOUDINARY_URL_PATTERNS})
          ORDER BY random() LIMIT ${take}`
        return rows.map(row => ({ category, ...row }))
      }
      case "avatars": {
        const rows = await db.$queryRaw<{ id: string; companyId: string; url: string }[]>`
          SELECT "id", "companyId", "avatarUrl" AS "url" FROM "employees"
          WHERE "avatarUrl" LIKE ANY(${CLOUDINARY_URL_PATTERNS})
          ORDER BY random() LIMIT ${take}`
        return rows.map(row => ({ category, ...row }))
      }
      case "receipts": {
        const rows = await db.$queryRaw<{ id: string; companyId: string; url: string }[]>`
          SELECT "id", "companyId", "receiptUrl" AS "url" FROM "expense_reports"
          WHERE "receiptUrl" LIKE ANY(${CLOUDINARY_URL_PATTERNS})
          ORDER BY random() LIMIT ${take}`
        return rows.map(row => ({ category, ...row }))
      }
      case "acquisition": {
        const rows = await db.$queryRaw<{
          id: string; companyId: string; acquisitionMessageId: string; storagePublicId: string
          filename: string; mimeType: string; sizeBytes: number; sha256: string | null
        }[]>`
          SELECT "id", "companyId", "acquisitionMessageId", "storagePublicId", "filename", "mimeType", "sizeBytes", "sha256"
          FROM "acquisition_attachments"
          WHERE "storagePublicId" IS NOT NULL AND "storagePublicId" NOT LIKE ${OVH_REF_PATTERN}
          ORDER BY random() LIMIT ${take}`
        return rows.map(row => ({ category, ...row, sizeBytes: toInt(row.sizeBytes) }))
      }
      case "vehicle-documents": {
        const rows = await db.$queryRaw<{ id: string; storageKey: string; sizeBytes: number; sha256: string }[]>`
          SELECT "id", "storageKey", "sizeBytes", "sha256" FROM "vehicle_document_versions"
          WHERE "storageProvider" = 'cloudinary'
          ORDER BY random() LIMIT ${take}`
        return rows.map(row => ({ category, ...row, sizeBytes: toInt(row.sizeBytes) }))
      }
      case "vehicle-imports": {
        const rows = await db.$queryRaw<{ id: string; storageId: string; sourceHash: string }[]>`
          SELECT "id", "storageId", "sourceHash" FROM "vehicle_address_imports"
          WHERE "storageId" LIKE ${IMPORT_SOURCE_PATTERN}
          ORDER BY random() LIMIT ${take}`
        return rows.map(row => ({ category, ...row }))
      }
    }
  }

  async applyRelocation(update: BackfillUpdate): Promise<boolean> {
    const db = this.db
    try {
      let count: number
      switch (update.category) {
        case "documents":
          count = await db.$executeRaw`UPDATE "documents" SET "url" = ${update.newUrl} WHERE "id" = ${update.id} AND "url" = ${update.oldUrl}`
          break
        case "signatures":
          count = await db.$executeRaw`UPDATE "signatures" SET "signatureUrl" = ${update.newUrl} WHERE "id" = ${update.id} AND "signatureUrl" = ${update.oldUrl}`
          break
        case "avatars":
          count = await db.$executeRaw`UPDATE "employees" SET "avatarUrl" = ${update.newUrl} WHERE "id" = ${update.id} AND "avatarUrl" = ${update.oldUrl}`
          break
        case "receipts":
          count = await db.$executeRaw`UPDATE "expense_reports" SET "receiptUrl" = ${update.newUrl} WHERE "id" = ${update.id} AND "receiptUrl" = ${update.oldUrl}`
          break
        case "acquisition":
          count = await db.$transaction(async tx => {
            const changed = await tx.$executeRaw`UPDATE "acquisition_attachments"
              SET "storagePublicId" = ${update.newRef}, "storageUrl" = ${update.newRef}
              WHERE "id" = ${update.id} AND "storagePublicId" = ${update.oldPublicId}`
            if (changed === 1) {
              // Document de chantier créé depuis cette pièce (pont Acquisition) : même référence, toujours gardée.
              await tx.$executeRaw`UPDATE "documents" SET "storagePublicId" = ${update.newRef}
                WHERE "sourceAcquisitionAttachmentId" = ${update.id} AND "storagePublicId" = ${update.oldPublicId}`
            }
            return changed
          })
          break
        case "vehicle-documents":
          count = await db.$executeRaw`UPDATE "vehicle_document_versions" SET "storageProvider" = 'ovh-s3'
            WHERE "id" = ${update.id} AND "storageProvider" = 'cloudinary' AND "storageKey" = ${update.storageKey}`
          break
        case "vehicle-imports":
          count = await db.$executeRaw`UPDATE "vehicle_address_imports" SET "storageId" = ${update.newStorageId}
            WHERE "id" = ${update.id} AND "storageId" = ${update.oldStorageId}`
          break
      }
      return count === 1
    } catch (error) {
      throw dbError(error)
    }
  }
}
