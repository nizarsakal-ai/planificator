import { NextResponse } from "next/server"
import { auth } from "@/auth"
import { prisma } from "@/lib/prisma"
import { documentWorksiteScope } from "@/lib/chantiers/document-access"
import { accessAcquisitionAttachment } from "@/lib/acquisition/access/attachment-access.service"
import { attachmentAccessResponse } from "@/lib/acquisition/access/attachment-access.handler"
import { isLegacyFileUrl } from "@/lib/storage/legacy-files"

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth()
  if (!session?.user) {
    return new NextResponse("Non autorisé", { status: 401 })
  }

  const { id } = await params
  const forceDownload = new URL(req.url).searchParams.get("dl") === "1"

  // Même règle que la fiche chantier (équipe interne) ou que le portail client (compte CLIENT) : un document ne
  // s'ouvre que si son chantier s'ouvre pour cet utilisateur.
  const scope = await documentWorksiteScope(prisma, session.user)
  if (!scope) return new NextResponse("Document introuvable", { status: 404 })

  const doc = await prisma.document.findFirst({
    where: { id, worksite: { companyId: session.user.companyId!, ...scope } },
    select: {
      url: true,
      name: true,
      mimeType: true,
      sourceAcquisitionAttachmentId: true,
    },
  })

  if (!doc) {
    return new NextResponse("Document introuvable", { status: 404 })
  }

  // PLAN-ACQ-005D — bridge : accès via route attachments (pas d’URL stockée)
  // Servi ici (et non par redirection vers la route des consultations, réservée au back-office) : l'accès au
  // chantier vient d'être vérifié ; l'entreprise, le statut et l'audit restent contrôlés par le service.
  if (doc.sourceAcquisitionAttachmentId) {
    return attachmentAccessResponse(await accessAcquisitionAttachment({
      context: { userId: session.user.id!, role: session.user.role, companyId: session.user.companyId },
      attachmentId: doc.sourceAcquisitionAttachmentId,
      mode: forceDownload ? "DOWNLOAD" : "VIEW",
      authorizedByWorksite: true,
    }))
  }

  if (!doc.url) {
    return new NextResponse("Document introuvable", { status: 404 })
  }

  // Fichier OVH (chemin /api/fichiers/…) : renvoi vers la route qui le sert après le même contrôle d'accès au chantier.
  if (isLegacyFileUrl(doc.url)) {
    const target = new URL(doc.url, req.url)
    if (forceDownload) target.searchParams.set("dl", "1")
    return NextResponse.redirect(target)
  }

  // Toute autre adresse (ancien hébergement de fichiers, abandonné) : fichier indisponible, sans redirection.
  return new NextResponse("Fichier indisponible", { status: 410 })
}
