import { PageBanner } from "@/components/layout/PageBanner"
import type { Metadata } from "next"
import Link from "next/link"
import { prisma } from "@/lib/prisma"
import { requireInvoiceDepositPage } from "@/lib/invoice-import/deposit-access"
import { listDeposits } from "@/lib/invoice-import/deposit.service"
import { Card, CardContent } from "@/components/ui/card"
import { InvoiceDepositUpload } from "@/components/factures/InvoiceDeposit"

export const metadata: Metadata = { title: "Déposer des factures clients" }
export const dynamic = "force-dynamic"
// Le dépôt lit des PDF et peut appeler l'OCR : même budget que l'import (40 s de lecture sous 60 s au plus).
export const maxDuration = 60
const dateFr = new Intl.DateTimeFormat("fr-FR", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Paris" })
const STATUS: Record<string, string> = { PREVIEW: "En attente de validation", COMMITTED: "Validé", CANCELLED: "Annulé" }

export default async function DepotFacturesClientsPage() {
  const ctx = await requireInvoiceDepositPage()
  const deposits = await listDeposits(prisma, ctx)
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="space-y-3">
        <PageBanner theme="depotFactures" title="Déposer des factures clients" subtitle="PDF ou photos, vérifiés puis validés par un administrateur" />
        <p className="text-sm text-slate-500">Déposez les PDF ou les photos des factures et avoirs clients, puis vérifiez ce qui a été lu. Un administrateur valide ensuite l’import : rien n’est enregistré dans les factures avant sa validation.</p>
      </div>
      <InvoiceDepositUpload />
      {deposits.length > 0 && (
        <Card><CardContent className="p-4">
          <h2 className="text-sm font-semibold text-slate-700">Mes dépôts</h2>
          <ul className="mt-2 space-y-1 text-sm">{deposits.map((d) => (
            <li key={d.id}><Link className="text-pf-primary-ink underline" href={`/depot-factures-clients/${d.id}`}>{dateFr.format(d.createdAt)}</Link> — {STATUS[d.status] ?? d.status}</li>
          ))}</ul>
        </CardContent></Card>
      )}
    </div>
  )
}
