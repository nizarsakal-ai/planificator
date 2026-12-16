import { prisma } from "@/lib/prisma"
import { resolveBillingAccess } from "@/lib/billing/access"
import { handleSuperPdpCallback } from "@/lib/billing/einvoice/superpdp-routes"

// Lot PA2 — retour de Super PDP après autorisation. Règles dans superpdp-routes.ts.
export const dynamic = "force-dynamic"
export async function GET(request: Request): Promise<Response> {
  return handleSuperPdpCallback(request, { access: resolveBillingAccess, db: prisma })
}
