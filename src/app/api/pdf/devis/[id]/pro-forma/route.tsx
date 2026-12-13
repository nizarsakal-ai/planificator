import { NextResponse } from "next/server"
import { renderToBuffer } from "@react-pdf/renderer"
import { prisma } from "@/lib/prisma"
import { requireBillingRoute } from "@/lib/billing/access"
import { buildQuotePdfData } from "@/lib/billing/pdf/quote-pdf"
import { toProformaPdfData } from "@/lib/billing/pdf/proforma"
import { DocumentPdf } from "@/lib/billing/pdf/DocumentPdf"

export const dynamic = "force-dynamic"

/** 13/12/2026 — facture pro forma d'un devis : même accès et même cloisonnement par société que le PDF du devis ; rien n'est enregistré. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const access = await requireBillingRoute()
  if (!access.ok) return access.response
  const { id } = await params
  if (typeof id !== "string" || id.length > 64) return new NextResponse(null, { status: 404 })
  const quote = await buildQuotePdfData(prisma, access.ctx.companyId, id)
  if (!quote) return new NextResponse(null, { status: 404 })
  // ?montants=ht : version hors taxes (ni TVA ni TTC).
  const htOnly = new URL(req.url).searchParams.get("montants") === "ht"
  const data = toProformaPdfData(quote, { htOnly })
  const buffer = await renderToBuffer(<DocumentPdf data={data} />)
  return new NextResponse(new Uint8Array(buffer), {
    status: 200,
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${data.number.replace(/[^A-Za-z0-9._-]/g, "-")}${htOnly ? "-HT" : ""}.pdf"`, "Cache-Control": "no-store" },
  })
}
