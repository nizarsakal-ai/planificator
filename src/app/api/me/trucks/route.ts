import { auth } from "@/auth"
import { prisma } from "@/lib/prisma"
import { handleMyTrucks } from "@/lib/vehicules/v3/driver-fuel-ticket-api"
import { defaultDocumentStorage } from "@/lib/vehicules/v3/document-storage.port"

export const dynamic = "force-dynamic"

/** GET /api/me/trucks — camions ouverts au ticket (chauffeur attitré, ou tous les actifs avec la coche ou en administrateur). */
export async function GET(request: Request) {
  return handleMyTrucks(request, { auth, db: prisma, storage: defaultDocumentStorage })
}
