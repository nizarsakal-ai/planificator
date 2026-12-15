import { PageBanner } from "@/components/layout/PageBanner"
import type { ReactNode } from "react"
import { requireAccountingPage } from "@/lib/accounting/ui/page-context"
import { AccountingNav } from "@/components/comptabilite/AccountingNav"

// Garde serveur commune à toutes les pages du module (chaque page la refait pour obtenir son contexte).
export default async function ComptabiliteLayout({ children }: { children: ReactNode }) {
  await requireAccountingPage()
  return (
    <div className="space-y-4">
      <PageBanner theme="comptabilite" title="Comptabilité" subtitle="Écritures, journaux et documents comptables de votre société" />
      <AccountingNav />
      {children}
    </div>
  )
}
