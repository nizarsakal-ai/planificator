// Lot A Planificator V2 : commandes d'achat (liste ; création sur /achats/nouveau). Drapeau STOCK_PURCHASING_ENABLED + ADMIN.
import { PageBanner } from "@/components/layout/PageBanner"
import Link from "next/link"
import { Boxes, FileUp, Plus } from "lucide-react"
import { prisma } from "@/lib/prisma"
import { stockPageAccess } from "@/lib/stock/access"
import { AdminOnlyNotice } from "@/components/stock/AdminOnlyNotice"
import { listPurchaseOrders } from "@/lib/stock/queries"
import { formatEuro } from "@/lib/billing/money"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { ORDER_STATUS_CLASS, ORDER_STATUS_LABEL, StockFlash } from "@/components/stock/StockFlash"

const dateFr = new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" })

export default async function PurchaseOrdersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await stockPageAccess()
  // Rôle ou société non habilités : refus rendu sur place, avant toute lecture métier.
  if (!ctx) return <AdminOnlyNotice />
  const params = await searchParams
  const orders = await listPurchaseOrders(prisma, ctx.companyId)
  const open = orders.filter((o) => o.status === "ORDERED" || o.status === "PARTIALLY_RECEIVED")

  return (
    <div className="space-y-4">
      <PageBanner theme="achats" title="Achats" subtitle={<>{orders.length} commande{orders.length > 1 ? "s" : ""} · {open.length} en attente de réception</>} />
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button asChild><Link href="/achats/nouveau"><Plus className="h-4 w-4" /> Nouvel achat</Link></Button>
        <Button variant="outline" asChild><Link href="/achats/import"><FileUp className="h-4 w-4" /> Importer une facture</Link></Button>
        <Button variant="outline" asChild><Link href="/stock"><Boxes className="h-4 w-4" /> Stock</Link></Button>
      </div>
      <StockFlash params={params} />

      <Card><CardContent className="p-0">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500"><tr><th className="px-3 py-2">N°</th><th className="px-3 py-2">Fournisseur</th><th className="hidden px-3 py-2 md:table-cell">Dépôt</th><th className="hidden px-3 py-2 lg:table-cell">Chantier</th><th className="hidden px-3 py-2 md:table-cell">Livraison prévue</th><th className="px-3 py-2 text-right">Total HT</th><th className="px-3 py-2">Statut</th></tr></thead>
          <tbody>
            {orders.length === 0 && <tr><td colSpan={7} className="px-3 py-8 text-center text-slate-400">Aucune commande d&apos;achat.</td></tr>}
            {orders.map((o) => (
              <tr key={o.id} className="border-t hover:bg-slate-50">
                <td className="px-3 py-2 font-medium"><Link href={`/achats/${o.id}`} className="text-pf-primary-ink hover:underline">{o.number}</Link></td>
                <td className="px-3 py-2">{o.supplier.name}</td>
                <td className="hidden px-3 py-2 md:table-cell">{o.warehouse.name}</td>
                <td className="hidden px-3 py-2 lg:table-cell">{o.worksite?.name ?? "—"}</td>
                <td className="hidden px-3 py-2 md:table-cell">{o.expectedAt ? dateFr.format(o.expectedAt) : "—"}</td>
                <td className="px-3 py-2 text-right tabular-nums">{formatEuro(o.totalHTCents)}</td>
                <td className="px-3 py-2"><span className={`rounded-full px-2 py-0.5 text-xs font-medium ${ORDER_STATUS_CLASS[o.status] ?? ""}`}>{ORDER_STATUS_LABEL[o.status] ?? o.status}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </CardContent></Card>
    </div>
  )
}
