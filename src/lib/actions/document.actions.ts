"use server"

import { auth } from "@/auth"
import { prisma } from "@/lib/prisma"
import { revalidatePath } from "next/cache"
import { DocumentType } from "@prisma/client"
import { shouldDeleteObjectStorageOnDocumentDelete } from "@/lib/documents/document-delete.policy"
import { deleteLegacyFileByUrl, legacyFileExtension, storeLegacyFile } from "@/lib/storage/legacy-files"

export async function uploadDocument(formData: FormData) {
  const session = await auth()
  if (!session?.user || !["ADMIN", "SUPER_ADMIN", "TEAM_LEADER"].includes(session.user.role)) {
    return { error: "Non autorisé" }
  }

  const worksiteId = formData.get("worksiteId") as string
  const type       = formData.get("type") as DocumentType
  const file       = formData.get("file") as File

  if (!file || !worksiteId) return { error: "Fichier manquant" }

  const worksite = await prisma.worksite.findFirst({
    where: { id: worksiteId, companyId: session.user.companyId! },
  })
  if (!worksite) return { error: "Chantier introuvable" }

  const bytes  = await file.arrayBuffer()
  const buffer = Buffer.from(bytes)

  // Normaliser le mimeType : file.type peut être vide sur certains navigateurs
  let mimeType = file.type
  if (!mimeType || mimeType === "application/octet-stream") {
    const lower = file.name.toLowerCase()
    if (lower.endsWith(".pdf"))   mimeType = "application/pdf"
    else if (lower.endsWith(".docx")) mimeType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    else if (lower.endsWith(".xlsx")) mimeType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  }

  // OVH (conteneur privé) : la base garde le chemin /api/fichiers/…, servi après contrôle d'accès au chantier.
  const { url } = await storeLegacyFile({
    companyId:   session.user.companyId!,
    kind:        "documents",
    worksiteId,
    bytes:       buffer,
    contentType: mimeType || "application/octet-stream",
    extension:   legacyFileExtension(file.name, mimeType),
  })

  const latStr = formData.get("latitude") as string | null
  const lngStr = formData.get("longitude") as string | null
  const latitude  = latStr  ? parseFloat(latStr)  : null
  const longitude = lngStr ? parseFloat(lngStr) : null

  await prisma.document.create({
    data: {
      worksiteId,
      name:     file.name,
      url,
      size:     file.size,
      mimeType,
      type:     type || DocumentType.DOCUMENT,
      latitude,
      longitude,
    },
  })

  revalidatePath(`/chantiers/${worksiteId}`)
  return { success: true }
}

export async function deleteDocument(documentId: string, worksiteId: string) {
  const session = await auth()
  if (!session?.user || !["ADMIN", "SUPER_ADMIN", "TEAM_LEADER"].includes(session.user.role)) {
    return { error: "Non autorisé" }
  }

  const doc = await prisma.document.findFirst({
    where: {
      id:      documentId,
      worksite: { companyId: session.user.companyId! },
    },
  })
  if (!doc) return { error: "Document introuvable" }

  if (shouldDeleteObjectStorageOnDocumentDelete(doc)) {
    try {
      await deleteLegacyFileByUrl(doc.url)
    } catch {
      // On continue même si la suppression chez OVH échoue (objet orphelin, plus référencé en base)
    }
  }

  await prisma.document.delete({ where: { id: documentId } })
  revalidatePath(`/chantiers/${worksiteId}`)
  return { success: true }
}
