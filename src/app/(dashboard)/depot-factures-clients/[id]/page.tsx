import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { prisma } from "@/lib/prisma"
import { requireInvoiceDepositPage } from "@/lib/invoice-import/deposit-access"
import { getDepositView } from "@/lib/invoice-import/deposit.service"
import { Card, CardContent } from "@/components/ui/card"
import { InvoiceDepositRows, InvoiceDepositUpload } from "@/components/factures/InvoiceDeposit"

export const metadata: Metadata = { title: "Mon dépôt de factures clients" }
export const dynamic = "force-dynamic"
export const maxDuration = 60

export default async function DepotFacturesClientsDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireInvoiceDepositPage()
  const { id } = await params
  const view = await getDepositView(prisma, ctx, id)
  if (!view) notFound()
  const back = <Link className="text-sm underline" href="/depot-factures-clients">Mes dépôts</Link>

  if (view.status !== "PREVIEW") {
    return (
      <div className="mx-auto max-w-2xl space-y-4">
        <h1 className="text-2xl font-bold text-slate-900">Dépôt {view.status === "COMMITTED" ? "validé" : "annulé"}</h1>
        {view.summary && <Card><CardContent className="p-4 text-sm">{view.summary.toImport} pièce(s) importée(s) par l’administrateur, {view.summary.skipped} ignorée(s).</CardContent></Card>}
        {back}
      </div>
    )
  }
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Mon dépôt</h1>
        <p className="mt-1 text-sm text-slate-500">Vérifiez et corrigez ce qui a été lu sur chaque pièce. Le dépôt est déjà visible de l’administrateur, qui le valide.</p>
      </div>
      <InvoiceDepositRows key={view.version} batchId={view.id} version={view.version} rows={view.rows} />
      <InvoiceDepositUpload batchId={view.id} />
      {back}
    </div>
  )
}
