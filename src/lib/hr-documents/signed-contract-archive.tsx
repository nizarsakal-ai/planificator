/**
 * Dossier salarié, lot 3 (19/12/2026) : un contrat ou un avenant signé par les DEUX parties est rangé tout seul dans le
 * dossier RH du salarié (coffre OVH), publié : le salarié le retrouve dans « Mes documents ».
 * Idempotent : la pièce porte la clé `signature:<id>` ; une signature déjà rangée n'est jamais reprise.
 * Rien n'est fait pour une société dont le coffre n'est pas chez OVH.
 */
import { createHash, randomUUID } from "node:crypto"
import { renderToBuffer } from "@react-pdf/renderer"
import type { PrismaClient } from "@prisma/client"
import type { ObjectStorage } from "@/lib/storage/object-storage"
import { SignedPdf } from "@/lib/hr-hours/signed-document-pdf"
import { getSignedDocument, type SignedDocument } from "@/lib/hr-hours/staff.service"
import { OVH_HR_STORE, OvhPrivateDrive } from "./ovh-drive"

export const SIGNATURE_UPLOAD_PREFIX = "signature:"
const MONTH = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit" })
const DAY = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", day: "2-digit", month: "2-digit", year: "numeric" })

export type ArchiveDeps = {
  storage: ObjectStorage; render?: (d: SignedDocument) => Promise<Uint8Array>; limit?: number
  /** Lecture du document signé (contenu figé et vérifié) ; remplaçable en test. */
  load?: (companyId: string, signatureId: string) => Promise<SignedDocument | null>
}

export async function archiveSignedContracts(db: PrismaClient, deps: ArchiveDeps): Promise<{ archived: number; skipped: number }> {
  const render = deps.render ?? (async (d: SignedDocument) => new Uint8Array(await renderToBuffer(<SignedPdf d={d} />)))
  const stores = await db.hrDocumentStore.findMany({ where: { accountEmail: OVH_HR_STORE }, select: { companyId: true, rootId: true } })
  let archived = 0, skipped = 0
  for (const store of stores) {
    const signatures = await db.employeeContractSignature.findMany({
      where: { companyId: store.companyId, status: "SIGNED", employerSignedAt: { not: null } },
      select: { id: true, kind: true, employeeId: true, employerSignedAt: true, employee: { select: { userId: true } } },
      orderBy: { employerSignedAt: "asc" }, take: deps.limit ?? 50,
    })
    for (const s of signatures) {
      const key = `${SIGNATURE_UPLOAD_PREFIX}${s.id}`
      const already = await db.hrDocument.findFirst({ where: { companyId: store.companyId, uploadKey: key }, select: { id: true } })
      if (already) continue
      const doc = await (deps.load ? deps.load(store.companyId, s.id) : getSignedDocument(db, { companyId: store.companyId }, s.id))
      if (!doc || !s.employee.userId) { skipped++; continue }
      try {
        const bytes = await render(doc)
        const drive = new OvhPrivateDrive(deps.storage)
        const fileId = await drive.allocate()
        await drive.put(fileId, store.rootId, bytes, "pdf")
        const when = s.employerSignedAt!
        const category = s.kind === "AMENDMENT" ? "AMENDMENT" : "CONTRACT"
        await db.hrDocument.create({ data: {
          id: randomUUID(), companyId: store.companyId, employeeId: s.employeeId, category, period: MONTH.format(when).slice(0, 7),
          title: `${category === "AMENDMENT" ? "Avenant" : "Contrat"} signé le ${DAY.format(when)}`.slice(0, 120), status: "PUBLISHED", version: 1,
          sha256: createHash("sha256").update(bytes).digest("hex"), size: bytes.length, driveFileId: fileId, rootId: store.rootId,
          uploadedById: s.employee.userId, uploadKey: key, uploadIntent: "signature", publishedAt: new Date(),
        } })
        archived++
      } catch (error) {
        skipped++
        console.error("[hr-documents] contrat signé non rangé", { name: error instanceof Error ? error.name : typeof error })
      }
    }
  }
  return { archived, skipped }
}
