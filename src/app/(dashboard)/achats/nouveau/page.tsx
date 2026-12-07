// Achats : saisie d'un nouvel achat (commande en brouillon). Drapeau STOCK_PURCHASING_ENABLED + ADMIN.
import type { Metadata } from "next"
import Link from "next/link"
import { prisma } from "@/lib/prisma"
import { PageBanner } from "@/components/layout/PageBanner"
import { AdminOnlyNotice } from "@/components/stock/AdminOnlyNotice"
import { ArticleOptions } from "@/components/stock/ArticleOptions"
import { SELECT_CLASS, StockFlash } from "@/components/stock/StockFlash"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { createPurchaseOrderAction } from "@/lib/actions/stock.actions"
import { stockPageAccess } from "@/lib/stock/access"
import { stockFormOptions } from "@/lib/stock/queries"

export const metadata: Metadata = { title: "Nouvel achat" }
const LINE_ROWS = 5

export default async function NewPurchaseOrderPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await stockPageAccess()
  // Rôle ou société non habilités : refus rendu sur place, avant toute lecture métier.
  if (!ctx) return <AdminOnlyNotice />
  const params = await searchParams
  const options = await stockFormOptions(prisma, ctx.companyId)

  return (
    <div className="space-y-4">
      <PageBanner theme="achats" title="Nouvel achat" subtitle="La commande est créée en brouillon ; vous la passez puis la réceptionnez depuis sa fiche." />
      <p className="text-sm text-slate-500"><Link href="/achats" className="hover:underline">Achats</Link> / Nouvel achat</p>
      <StockFlash params={params} />

      <Card><CardContent className="space-y-3 p-4">
        {options.suppliers.length === 0 || options.warehouses.length === 0
          ? <p className="text-sm text-slate-500">Il faut au moins un fournisseur actif et un dépôt actif pour créer une commande.</p>
          : <form action={createPurchaseOrderAction} className="space-y-3">
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              <select name="supplierId" required className={SELECT_CLASS} aria-label="Fournisseur">{options.suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
              <select name="warehouseId" required className={SELECT_CLASS} aria-label="Dépôt de livraison">{options.warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
              <select name="worksiteId" className={SELECT_CLASS} aria-label="Chantier"><option value="">Sans chantier</option>{options.worksites.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
              <Input name="expectedAt" type="date" aria-label="Livraison prévue" />
            </div>
            <div className="space-y-2">
              {Array.from({ length: LINE_ROWS }, (_, i) => (
                <div key={i} className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                  <select name={`line${i}_article`} className={SELECT_CLASS} aria-label={`Article, ligne ${i + 1}`}><option value="">Article (facultatif)</option><ArticleOptions articles={options.articles} /></select>
                  <Input name={`line${i}_designation`} maxLength={500} placeholder="Désignation (si pas d'article)" aria-label={`Désignation, ligne ${i + 1}`} />
                  <Input name={`line${i}_quantity`} inputMode="decimal" placeholder="Quantité" aria-label={`Quantité, ligne ${i + 1}`} />
                  <Input name={`line${i}_price`} inputMode="decimal" placeholder="Prix HT (€), vide = prix de l'article" aria-label={`Prix unitaire, ligne ${i + 1}`} />
                </div>
              ))}
            </div>
            <Input name="notes" maxLength={2000} placeholder="Notes (facultatif)" aria-label="Notes" />
            <div className="flex flex-wrap gap-2">
              <Button type="submit">Créer la commande (brouillon)</Button>
              <Button variant="outline" asChild><Link href="/achats">Annuler</Link></Button>
            </div>
          </form>}
      </CardContent></Card>
    </div>
  )
}
