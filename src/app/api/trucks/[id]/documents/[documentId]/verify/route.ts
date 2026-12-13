import { auth } from "@/auth"
import { prisma } from "@/lib/prisma"
import { handleDocumentVerify } from "@/lib/vehicules/v3/document-api"
import { defaultDocumentStorage } from "@/lib/vehicules/v3/document-storage.port"
import type { DocumentServiceDeps } from "@/lib/vehicules/v3/document-service"

// V3 Lot 1 — validation humaine de la version courante.
export async function POST(request: Request, context: { params: Promise<{ id: string; documentId: string }> }, deps: DocumentServiceDeps = { auth, db: prisma, storage: defaultDocumentStorage }) {
  const { id, documentId } = await context.params
  return handleDocumentVerify(request, id, documentId, deps)
}
