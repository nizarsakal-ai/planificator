"use server"

import { auth } from "@/auth"
import { prisma } from "@/lib/prisma"
import { revalidatePath } from "next/cache"
import { v2 as cloudinary } from "cloudinary"
import { DocumentType } from "@prisma/client"
import { shouldDeleteObjectStorageOnDocumentDelete, shouldDestroyCloudinaryOnDocumentDelete } from "@/lib/documents/document-delete.policy"
import { getFileStorageProvider } from "@/lib/storage/object-storage"
import { deleteLegacyFileByUrl, legacyFileExtension, storeLegacyFile } from "@/lib/storage/legacy-files"

// Le SDK lit CLOUDINARY_URL automatiquement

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

  let url: string
  if (getFileStorageProvider() === "ovh") {
    // OVH (conteneur privé) : la base garde le chemin /api/fichiers/…, servi après contrôle d'accès au chantier.
    url = (await storeLegacyFile({
      companyId:   session.user.companyId!,
      kind:        "documents",
      worksiteId,
      bytes:       buffer,
      contentType: mimeType || "application/octet-stream",
      extension:   legacyFileExtension(file.name, mimeType),
    })).url
  } else {
    // Upload vers Cloudinary
    const result = await new Promise<{ secure_url: string; public_id: string }>((resolve, reject) => {
      cloudinary.uploader.upload_stream(
        {
          folder:        `planificator/${session.user.companyId}/${worksiteId}`,
          resource_type: "auto",
          use_filename:  true,
          unique_filename: true,
          access_mode:   "public",
        },
        (err, res) => {
          if (err || !res) return reject(err ?? new Error("Upload failed"))
          resolve(res as { secure_url: string; public_id: string })
        }
      ).end(buffer)
    })
    url = result.secure_url
  }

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
  } else if (shouldDestroyCloudinaryOnDocumentDelete(doc)) {
    try {
      const url = doc.url!
      const matches = url.match(/\/v\d+\/(.+)\.[a-z]+$/)
      if (matches?.[1]) {
        await cloudinary.uploader.destroy(matches[1], { resource_type: "auto" })
      }
    } catch {
      // On continue même si la suppression Cloudinary échoue
    }
  }

  await prisma.document.delete({ where: { id: documentId } })
  revalidatePath(`/chantiers/${worksiteId}`)
  return { success: true }
}
