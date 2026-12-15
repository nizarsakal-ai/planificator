// Export CSV du coût des logements par chantier (mois précédent et mois en cours). ADMIN / SUPER_ADMIN seulement.
import { NextResponse } from "next/server"
import { auth } from "@/auth"
import { businessDay } from "@/lib/time/business-day"
import { prisma } from "@/lib/prisma"
import { loadHousingCostByWorksite } from "@/lib/housing/housing-cost-by-worksite"
import { housingCostCsv } from "@/lib/housing/housing-cost-csv"

export const dynamic = "force-dynamic"
const none = (status: number) => new NextResponse(null, { status, headers: { "Cache-Control": "no-store" } })

export async function GET(): Promise<Response> {
  const session = await auth()
  if (!session?.user) return none(401)
  if (!["ADMIN", "SUPER_ADMIN"].includes(session.user.role) || !session.user.companyId) return none(403)

  const today = businessDay(new Date())
  try {
    const data = await loadHousingCostByWorksite(prisma, session.user.companyId, today)
    const last = data.months[data.months.length - 1] ?? today.toISOString().slice(0, 7)
    return new NextResponse(housingCostCsv(data), {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="cout-logements-par-chantier-${last}.csv"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    })
  } catch (err) {
    console.error("[logements] export coût par chantier", err instanceof Error ? err.name : "Error")
    return none(500)
  }
}
