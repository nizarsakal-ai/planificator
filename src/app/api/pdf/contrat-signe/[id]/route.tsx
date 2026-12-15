// Heures RH, lot 13 : PDF d'un contrat ou d'un avenant SIGNÉ par le salarié (signature électronique simple du lot 10).
// Deux lecteurs seulement : le responsable habilité de la société, ou le salarié signataire lui-même. Le contenu est
// celui figé à la demande de signature ; si son empreinte ne correspond plus, aucun PDF n'est produit.
import { NextResponse } from "next/server"
import { renderToBuffer } from "@react-pdf/renderer"
import { prisma } from "@/lib/prisma"
import { hrHoursDenialStatus, resolveHrHoursAccess, resolveHrSelf } from "@/lib/hr-hours/access"
import { isHrHoursEnabled } from "@/lib/hr-hours/hr-hours-feature-flag"
import { SignedPdf } from "@/lib/hr-hours/signed-document-pdf"
import { getSignedDocument } from "@/lib/hr-hours/staff.service"

export const dynamic = "force-dynamic"
const ID = /^[A-Za-z0-9_-]{1,64}$/
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isHrHoursEnabled()) return new NextResponse("Introuvable", { status: 404 })
  const { id } = await params
  if (!ID.test(id)) return new NextResponse("Introuvable", { status: 404 })
  // Responsable habilité : tout document signé de sa société. Sinon : le salarié, pour ses propres documents.
  const admin = await resolveHrHoursAccess()
  let scope: { companyId: string; employeeId?: string }
  if (admin.ok) scope = { companyId: admin.context.companyId }
  else {
    if (admin.reason === "UNAUTHENTICATED" || admin.reason === "MODULE_DISABLED") return new NextResponse("Non autorisé", { status: hrHoursDenialStatus(admin.reason) })
    const self = await resolveHrSelf()
    if (self === "UNAUTHENTICATED") return new NextResponse("Non autorisé", { status: 401 })
    if (!self) return new NextResponse("Non autorisé", { status: 403 })
    scope = { companyId: self.companyId, employeeId: self.employeeId }
  }
  const doc = await getSignedDocument(prisma, scope, id)
  if (!doc) return new NextResponse("Document signé introuvable", { status: 404 })
  const buffer = await renderToBuffer(<SignedPdf d={doc} />)
  return new NextResponse(new Uint8Array(buffer), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="document-signe-${doc.id}.pdf"`, "Cache-Control": "private, no-store" },
  })
}
