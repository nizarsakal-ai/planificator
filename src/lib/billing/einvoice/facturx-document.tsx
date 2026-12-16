/**
 * Lot PA1 — PDF Factur-X complet d'une facture émise (PDF habituel + XML EN 16931 joint).
 * Partagé par le téléchargement (route PDF) et la transmission à la plateforme agréée.
 */
import { renderToBuffer } from "@react-pdf/renderer"
import type { PrismaClient } from "@prisma/client"
import { buildInvoicePdfData } from "@/lib/billing/pdf/invoice-pdf"
import { DocumentPdf } from "@/lib/billing/pdf/DocumentPdf"
import { buildFacturX } from "./facturx.service"
import { attachFacturX } from "./facturx-pdf"

type Built = Awaited<ReturnType<typeof buildFacturX>>
export type FacturXPdfResult = Exclude<Built, { status: "OK" }> | { status: "OK"; number: string; xml: string; pdf: Uint8Array }

/** Lève DocumentIntegrityError comme buildFacturX / buildInvoicePdfData. */
export async function buildFacturXPdf(db: PrismaClient, companyId: string, invoiceId: string): Promise<FacturXPdfResult> {
  const einvoice = await buildFacturX(db, companyId, invoiceId)
  if (einvoice.status !== "OK") return einvoice
  const data = await buildInvoicePdfData(db, companyId, invoiceId)
  if (!data) return { status: "NOT_FOUND" }
  const buffer = await renderToBuffer(<DocumentPdf data={data} />)
  const pdf = await attachFacturX(new Uint8Array(buffer), einvoice.xml, { title: `${einvoice.title} ${einvoice.number}`, issueDate: einvoice.issueDate })
  return { status: "OK", number: einvoice.number, xml: einvoice.xml, pdf }
}
