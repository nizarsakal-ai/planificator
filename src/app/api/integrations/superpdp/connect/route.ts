import { prisma } from "@/lib/prisma"
import { resolveBillingAccess } from "@/lib/billing/access"
import { handleSuperPdpConnect } from "@/lib/billing/einvoice/superpdp-routes"

// Lot PA2 — démarrage de la connexion Super PDP de la société. Règles dans superpdp-routes.ts.
export const dynamic = "force-dynamic"
export async function GET(request: Request): Promise<Response> {
  return handleSuperPdpConnect(request, { access: resolveBillingAccess, db: prisma })
}
