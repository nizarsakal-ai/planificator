// Achats : import d'une facture fournisseur qui préremplit l'achat (commande reçue, stock, matériel).
// Drapeau STOCK_PURCHASING_ENABLED + ADMIN, et accès à la comptabilité (la facture y est enregistrée en attente).
import type { Metadata } from "next"
import Link from "next/link"
import { prisma } from "@/lib/prisma"
import { PageBanner } from "@/components/layout/PageBanner"
import { AdminOnlyNotice } from "@/components/stock/AdminOnlyNotice"
import { PurchaseImportForm } from "@/components/stock/PurchaseImportForm"
import { PurchasePrerequisites } from "@/components/stock/PurchasePrerequisites"
import { StockFlash } from "@/components/stock/StockFlash"
import { resolveAccountingAccessForRequest } from "@/lib/accounting/access/accounting-access"
import { isEquipmentRentalEnabled } from "@/lib/equipment/equipment-feature-flag"
import { stockPageAccess } from "@/lib/stock/access"
import { MAX_INVOICE_LINES } from "@/lib/stock/invoice-lines"
import { stockFormOptions } from "@/lib/stock/queries"

export const metadata: Metadata = { title: "Importer une facture d'achat" }
// Lecture de la facture (en-tête et lignes) par le service d'extraction : marge de temps pour un PDF de plusieurs pages.
export const maxDuration = 120

export default async function PurchaseImportPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await stockPageAccess()
  // Rôle ou société non habilités : refus rendu sur place, avant toute lecture métier.
  if (!ctx) return <AdminOnlyNotice />
  const accounting = await resolveAccountingAccessForRequest()
  const options = accounting.ok ? await stockFormOptions(prisma, ctx.companyId) : null
  return (
    <div className="space-y-4">
      <PageBanner theme="achats" title="Importer une facture" subtitle="La facture préremplit l'achat ; vous vérifiez, puis le stock et le matériel sont mis à jour." />
      <p className="text-sm text-slate-500"><Link href="/achats" className="hover:underline">Achats</Link> / Importer une facture</p>
      <StockFlash params={await searchParams} />
      {options && options.warehouses.length === 0
        ? <PurchasePrerequisites missingSupplier={false} missingWarehouse returnTo="/achats/import" purpose="recevoir un achat" />
        : options
        ? <PurchaseImportForm warehouses={options.warehouses} worksites={options.worksites} equipmentEnabled={isEquipmentRentalEnabled()} maxLines={MAX_INVOICE_LINES}
            articles={options.articles.map((a) => ({ id: a.id, reference: a.reference, designation: a.designation, unit: a.unit }))} />
        : <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">L&apos;import d&apos;une facture enregistre aussi la pièce en comptabilité : il demande l&apos;accès au module Comptabilité.</p>}
    </div>
  )
}
