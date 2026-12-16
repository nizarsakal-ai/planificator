import { NextResponse } from "next/server"
import { renderToBuffer } from "@react-pdf/renderer"
import { prisma } from "@/lib/prisma"
import { requireBillingRoute } from "@/lib/billing/access"
import { buildInvoicePdfData } from "@/lib/billing/pdf/invoice-pdf"
import { DocumentIntegrityError } from "@/lib/billing/document-integrity"
import { DocumentPdf } from "@/lib/billing/pdf/DocumentPdf"
import { buildFacturX } from "@/lib/billing/einvoice/facturx.service"
import { buildFacturXPdf } from "@/lib/billing/einvoice/facturx-document"

export const dynamic = "force-dynamic"

const text = (body: string, status: number) => new NextResponse(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } })
const integrityRefusal = (e: DocumentIntegrityError) => text(`Pièce ${e.documentNumber} refusée : totaux enregistrés différents du recalcul des lignes. Contactez l'administrateur.`, 409)
const fileName = (number: string) => number.replace(/[^A-Za-z0-9._-]/g, "-")

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const access = await requireBillingRoute()
  if (!access.ok) return access.response
  const { id } = await params
  if (typeof id !== "string" || id.length > 64) return new NextResponse(null, { status: 404 })
  // Lot FX1 : `?format=facturx` (PDF avec le XML joint) ou `?format=xml` (XML seul) ; sans paramètre, PDF habituel.
  const format = new URL(req.url).searchParams.get("format")
  if (format !== null && format !== "facturx" && format !== "xml") return new NextResponse(null, { status: 404 })
  let einvoice: Awaited<ReturnType<typeof buildFacturX>> | null = null
  if (format) {
    try {
      einvoice = await buildFacturX(prisma, access.ctx.companyId, id)
    } catch (e) {
      if (e instanceof DocumentIntegrityError) return integrityRefusal(e)
      throw e
    }
    if (einvoice.status === "NOT_FOUND") return new NextResponse(null, { status: 404 })
    if (einvoice.status === "DRAFT") return text("Facture électronique indisponible : la pièce n'est pas encore émise.", 409)
    if (einvoice.status === "INCOMPLETE") return text(`Facture électronique de la pièce ${einvoice.number} impossible à produire :\n- ${einvoice.issues.map((i) => i.message).join("\n- ")}\n\nLe PDF habituel reste disponible.`, 422)
    if (format === "xml") {
      return new NextResponse(einvoice.xml, { status: 200, headers: { "Content-Type": "application/xml; charset=utf-8", "Content-Disposition": `attachment; filename="${fileName(einvoice.number)}-factur-x.xml"`, "Cache-Control": "no-store" } })
    }
  }
  if (einvoice?.status === "OK") {
    let built
    try {
      built = await buildFacturXPdf(prisma, access.ctx.companyId, id)
    } catch (e) {
      if (e instanceof DocumentIntegrityError) return integrityRefusal(e)
      throw e
    }
    if (built.status !== "OK") return new NextResponse(null, { status: 404 })
    return new NextResponse(new Uint8Array(built.pdf), {
      status: 200,
      headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${fileName(built.number)}-factur-x.pdf"`, "Cache-Control": "no-store" },
    })
  }
  let data
  try {
    data = await buildInvoicePdfData(prisma, access.ctx.companyId, id)
  } catch (e) {
    // P1-01 : pièce émise incohérente (totaux stockés ≠ recalcul) ⇒ refus explicite, jamais un PDF d'un autre montant.
    if (e instanceof DocumentIntegrityError) return integrityRefusal(e)
    throw e
  }
  if (!data) return new NextResponse(null, { status: 404 })
  const buffer = await renderToBuffer(<DocumentPdf data={data} />)
  return new NextResponse(new Uint8Array(buffer), {
    status: 200,
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${fileName(data.number)}.pdf"`, "Cache-Control": "no-store" },
  })
}
