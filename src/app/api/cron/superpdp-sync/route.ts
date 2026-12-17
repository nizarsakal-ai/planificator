// Lot PA5 — passage quotidien Super PDP (factures reçues, encaissements à déclarer) — Bearer CRON_SECRET.
// Inactif (404) tant que l'application Super PDP de Planificator n'est pas déclarée dans Vercel.
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { assertCronBearerAuth } from "@/lib/cron/assert-cron-bearer-auth"
import { runSuperPdpSync } from "@/lib/billing/einvoice/superpdp-sync.service"

export const dynamic = "force-dynamic"
// Téléchargement et lecture de chaque facture reçue : marge de temps pour plusieurs sociétés.
export const maxDuration = 300

export async function GET(req: Request) {
  const denied = assertCronBearerAuth(req)
  if (denied) return denied
  try {
    const report = await runSuperPdpSync(prisma)
    if (!report) return new NextResponse(null, { status: 404 })
    const { companies, imported, declared, buyerStatuses, alerts, emails, failures } = report
    return NextResponse.json({ ok: true, companies, imported, declared, buyerStatuses, alerts, emails, failures }, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    console.error("[cron] superpdp-sync en échec", error instanceof Error ? error.name : "erreur")
    return NextResponse.json({ ok: false }, { status: 500 })
  }
}
