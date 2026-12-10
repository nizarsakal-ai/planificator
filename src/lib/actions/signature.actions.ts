"use server"

import { auth } from "@/auth"
import { prisma } from "@/lib/prisma"
import { revalidatePath } from "next/cache"
import { v2 as cloudinary } from "cloudinary"
import { getFileStorageProvider } from "@/lib/storage/object-storage"
import { deleteLegacyFileByUrl, storeLegacyFile } from "@/lib/storage/legacy-files"

const PNG_DATA_URL = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/
const MAX_SIGNATURE_BYTES = 2 * 1024 * 1024

export async function saveSignature(assignmentId: string, signatureDataUrl: string) {
  const session = await auth()
  if (!session?.user || session.user.role !== "TEAM_LEADER") {
    return { error: "Non autorisé" }
  }

  const employee = await prisma.employee.findFirst({
    where: { userId: session.user.id!, companyId: session.user.companyId! },
    select: { id: true },
  })
  if (!employee) return { error: "Employé introuvable" }

  // Vérifier que l'assignment appartient à l'équipe du chef
  const assignment = await prisma.assignment.findFirst({
    where: {
      id: assignmentId,
      team: { leaderId: employee.id, companyId: session.user.companyId! },
    },
    select: { id: true, worksiteId: true, signature: { select: { signatureUrl: true } } },
  })
  if (!assignment) return { error: "Affectation introuvable" }

  let signatureUrl: string
  if (getFileStorageProvider() === "ovh") {
    // OVH (conteneur privé) : image PNG décodée côté serveur, chemin /api/fichiers/… en base.
    const match = PNG_DATA_URL.exec(signatureDataUrl)
    const bytes = match ? Buffer.from(match[1], "base64") : null
    if (!bytes || bytes.byteLength === 0 || bytes.byteLength > MAX_SIGNATURE_BYTES) {
      return { error: "Signature invalide" }
    }
    signatureUrl = (await storeLegacyFile({
      companyId: session.user.companyId!,
      kind: "signatures",
      bytes,
      contentType: "image/png",
      extension: "png",
    })).url
  } else {
    // Upload la signature (base64 PNG) vers Cloudinary
    const uploadResult = await cloudinary.uploader.upload(signatureDataUrl, {
      folder: `planificator/signatures`,
      resource_type: "image",
      access_mode: "public",
    })
    signatureUrl = uploadResult.secure_url
  }

  await prisma.signature.upsert({
    where: { assignmentId },
    create: {
      assignmentId,
      signedById: employee.id,
      signatureUrl,
    },
    update: {
      signedById: employee.id,
      signatureUrl,
      signedAt: new Date(),
    },
  })

  // Signature remplacée : l'ancienne image OVH n'est plus référencée (sans effet pour une adresse Cloudinary).
  const previous = assignment.signature?.signatureUrl
  if (previous && previous !== signatureUrl) {
    await deleteLegacyFileByUrl(previous).catch(() => undefined)
  }

  revalidatePath("/planning/equipe")
  revalidatePath(`/chantiers/${assignment.worksiteId}`)
  return { success: true }
}
