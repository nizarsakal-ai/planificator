// Pièce d'un dépôt délégué en attente : privée (habilitation de dépôt + société + lot du déposant), jamais mise en cache.
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { resolveInvoiceDepositAccess } from "@/lib/invoice-import/deposit-access"
import { getDepositFile } from "@/lib/invoice-import/deposit.service"
export const dynamic = "force-dynamic"
export async function GET(_request: Request, { params }: { params: Promise<{ id: string; fileId: string }> }) {
  const absent = () => new NextResponse(null, { status: 404, headers: { "Cache-Control": "no-store" } })
  const ctx = await resolveInvoiceDepositAccess()
  if (!ctx) return absent()
  const { id, fileId } = await params
  const file = await getDepositFile(prisma, ctx, id, fileId)
  if (!file) return absent()
  return new NextResponse(new Uint8Array(file.data), { headers: {
    "Content-Type": file.mime, "Content-Disposition": `inline; filename="${file.originalName.replace(/[^A-Za-z0-9._-]/g, "-")}"`,
    "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
  } })
}
