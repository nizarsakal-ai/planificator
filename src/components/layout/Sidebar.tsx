"use client"

import { usePathname } from "next/navigation"
import { PlanificatorLogo } from "@/components/brand/PlanificatorLogo"
import {
  getNavItems,
  getActiveNavHref,
  withHrDocumentNavItems, withAccountingNavItem,
  withBillingNavItems, withSupplierIntakeNavItem, withInvoiceDepositNavItem, withWorksitePhotosNavItem, withProspectionNavItem, withStockPurchasingNavItems, withEquipmentNavItem, withBudgetNavItem, withTasksNavItem, withMessagingNavItem, withPilotMissionNavItem, withPilotReviewNavItem, withFuelTicketNavItem, withCrmAutomationNavItems,
  withAssistantConnectorNavItems, withDocumentStudioNavItem, withPayrollPrepNavItem, withMarketingShopNavItems,
  withReservesNavItem, withSalesDashboardNavItem, withImprimerieNavItem,
} from "@/lib/navigation/nav-config"
import { getActiveNavCategoryId, groupNavItems } from "@/lib/navigation/nav-categories"
import { withModuleAccessNavView } from "@/lib/access/module-nav"
import { NavCategories } from "@/components/layout/NavCategories"
import type { Role } from "@prisma/client"

// ─── Types ───────────────────────────────────────────────────────────────────

interface SidebarUser {
  id: string
  name?: string | null
  email?: string | null
  image?: string | null
  role: Role
  companyId: string | null
  /** Accès délégués : modules cochés et disponibles (calcul serveur) ; affichage seulement. */
  moduleAccessKeys?: string[]
  /** Calculé côté serveur (flag + rôle + société) ; affichage seulement, pas une autorisation. */
  accountingNavVisible?: boolean
  imprimerieNavVisible?: boolean
  /** Lot C : lien « Devis » (drapeau BILLING_COMPLETE_ENABLED) ; affichage seulement. */
  billingNavVisible?: boolean
  hrDocumentsNavVisible?: boolean
  hrDocumentsManageNavVisible?: boolean
  supplierIntakeNavVisible?: boolean
  invoiceDepositNavVisible?: boolean
  /** Photos d'engins (SPEC-WORKSITE-PHOTOS-001) : drapeau serveur + rôle interne ; affichage seulement. */
  worksitePhotosNavVisible?: boolean
  fuelTicketNavVisible?: boolean
  prospectionNavVisible?: boolean
  /** Lot A V2 : « Stock » et « Achats » (drapeau STOCK_PURCHASING_ENABLED + ADMIN/SUPER_ADMIN + société) ; affichage seulement. */
  stockPurchasingNavVisible?: boolean
  /** Lot B V2 : « Matériel » (drapeau EQUIPMENT_RENTAL_ENABLED + ADMIN/SUPER_ADMIN + société) ; affichage seulement. */
  equipmentNavVisible?: boolean
  budgetNavVisible?: boolean
  crmNavVisible?: boolean // Lot E V2
  automationNavVisible?: boolean // Lot E V2
  assistantNavVisible?: boolean // Lot F V2
  assistantMenuReplaced?: boolean // Étape 3 : entrée « Propositions » remplacée par l’onglet Propositions du copilote (drapeau, désactivé)
  connectorsNavVisible?: boolean // Lot F V2
  documentStudioNavVisible?: boolean // Lot G V2
  payrollPrepNavVisible?: boolean // Lot H V2
  marketingShopNavVisible?: boolean // Lot I V2
  reservesNavVisible?: boolean // Lot D V2
  salesDashboardNavVisible?: boolean // Lot D V2
  messagingNavVisible?: boolean // 13/12/2026 : messagerie interne (drapeaux serveur + société)
  copilotVisible?: boolean // IA-1 : entrée « Assistant IA » sous « Dashboard »
}

// ─── Sidebar ─────────────────────────────────────────────────────────────────

/** Barre latérale : colonne à plat séparée du contenu par un trait (Clair, Sombre ou Terre selon Apparence), catégories, pied commun. */

export function Sidebar({ user }: { user: SidebarUser }) {
  const pathname = usePathname()
  const navItems = withBudgetNavItem(withMarketingShopNavItems(withPayrollPrepNavItem(withDocumentStudioNavItem(withAssistantConnectorNavItems(withFuelTicketNavItem(withStockPurchasingNavItems(withProspectionNavItem(withHrDocumentNavItems(withEquipmentNavItem(withWorksitePhotosNavItem(withSupplierIntakeNavItem(withCrmAutomationNavItems(withBillingNavItems(withAccountingNavItem(withImprimerieNavItem(withInvoiceDepositNavItem(getNavItems(user.role), user.invoiceDepositNavVisible === true), user.imprimerieNavVisible === true), user.accountingNavVisible === true), user.billingNavVisible === true), user.crmNavVisible === true, user.automationNavVisible === true), user.supplierIntakeNavVisible === true), user.worksitePhotosNavVisible === true), user.equipmentNavVisible === true), user.hrDocumentsNavVisible === true, user.hrDocumentsManageNavVisible === true), user.prospectionNavVisible === true), user.stockPurchasingNavVisible === true), user.fuelTicketNavVisible === true), user.assistantNavVisible === true && user.assistantMenuReplaced !== true, user.connectorsNavVisible === true), user.documentStudioNavVisible === true), user.payrollPrepNavVisible === true), user.marketingShopNavVisible === true), user.budgetNavVisible === true)
  // Lot D V2 : composition de main (navItems, inchangée), puis entrées « Réserves » et « Indicateurs commerciaux » (visibilités serveur).
  // 13/12/2026 — « Tâches » : ajoutée en dernier (administrateur avec société), sans toucher aux compositions précédentes.
  const menuItems = withPilotReviewNavItem(withPilotMissionNavItem(withMessagingNavItem(withTasksNavItem(withSalesDashboardNavItem(withReservesNavItem(navItems, user.reservesNavVisible === true), user.salesDashboardNavVisible === true), (user.role === "ADMIN" || user.role === "SUPER_ADMIN") && !!user.companyId), user.messagingNavVisible === true), (user.role === "ADMIN" || user.role === "SUPER_ADMIN") && !!user.companyId), user.role === "SUPER_ADMIN")
  const activeHref = getActiveNavHref(menuItems, pathname)
  // Regroupement par catégories APRÈS la composition des drapeaux : aucune entrée ajoutée, perdue ou dupliquée.
  const grouped = groupNavItems(menuItems)
  const activeCategoryId = getActiveNavCategoryId(grouped, activeHref)
  // Accès délégués : entrées des modules cochés par le SUPER_ADMIN (liste calculée côté serveur) ; sans coche, vue inchangée.
  const view = withModuleAccessNavView(menuItems, user.moduleAccessKeys, pathname, { activeHref, grouped, activeCategoryId })

  return (
    // data-appearance-scope : surface qualifiée pour le thème sombre (Apparence).
    <aside data-appearance-scope="" className="hidden md:flex w-[15.5rem] shrink-0 h-screen">
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden [@media(max-height:640px)]:overflow-y-auto border-r border-pf-line bg-pf-card text-pf-ink">
        <div className="flex h-[72px] shrink-0 items-center px-5">
          <PlanificatorLogo subtitle="Planning d'équipes" />
        </div>

        <nav className="flex-1 overflow-y-auto [@media(max-height:640px)]:flex-none [@media(max-height:640px)]:overflow-visible px-3 pb-3" aria-label="Menu principal">
          <NavCategories categories={view.grouped.categories} activeHref={view.activeHref} activeCategoryId={view.activeCategoryId} navigationKey={pathname} assistantEntry={user.copilotVisible === true} />
        </nav>
      </div>
    </aside>
  )
}
