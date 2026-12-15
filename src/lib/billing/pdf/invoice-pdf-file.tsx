// PDF d'une facture sous forme de fichier (pièce jointe d'un courrier). Même source que /api/pdf/facture/[id] :
// contenu figé au snapshot d'émission ; une pièce incohérente lève DocumentIntegrityError (jamais un PDF d'un autre montant).
import type { Prisma, PrismaClient } from "@prisma/client"
import { renderToBuffer } from "@react-pdf/renderer"
import { buildInvoicePdfData } from "./invoice-pdf"
import { DocumentPdf } from "./DocumentPdf"

type Db = PrismaClient | Prisma.TransactionClient

export interface InvoicePdfFile { filename: string; content: Buffer; contentType: "application/pdf" }

export async function renderInvoicePdfFile(db: Db, companyId: string, invoiceId: string): Promise<InvoicePdfFile | null> {
  const data = await buildInvoicePdfData(db, companyId, invoiceId)
  if (!data) return null
  const content = await renderToBuffer(<DocumentPdf data={data} />)
  return { filename: `${data.number.replace(/[^A-Za-z0-9._-]/g, "-")}.pdf`, content: Buffer.from(content), contentType: "application/pdf" }
}
