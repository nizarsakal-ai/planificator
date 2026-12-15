"use client"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { cn } from "@/lib/utils"
import { ACCOUNTING_TABS, activeAccountingTab } from "@/lib/accounting/ui/accounting-nav"

// Cinq onglets (Achats, Ventes, Devis, Banque, Plus) : les écrans experts sont regroupés sous « Plus ».
export function AccountingNav() {
  const active = activeAccountingTab(usePathname())
  return (
    <nav aria-label="Comptabilité" className="flex flex-wrap items-center gap-1 border-b border-slate-200">
      {ACCOUNTING_TABS.map((item) => (
        <Link key={item.href} href={item.href} aria-current={item.href === active ? "page" : undefined}
          className={cn("-mb-px border-b-2 px-3 py-2 text-sm font-medium", item.href === active ? "border-pf-primary text-pf-primary-ink" : "border-transparent text-slate-600 hover:border-slate-300 hover:text-slate-900")}>
          {item.label}
        </Link>
      ))}
    </nav>
  )
}
