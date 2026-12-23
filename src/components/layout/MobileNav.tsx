"use client"

import { useEffect, useRef, useState } from "react"
import { usePathname } from "next/navigation"
import { Menu, X } from "@/components/icons/icones"
import { cn } from "@/lib/utils"
import { PlanificatorLogo } from "@/components/brand/PlanificatorLogo"
import { getActiveNavHref, getNavItems, withHrDocumentNavItems, withAccountingNavItem, withBillingNavItems, withSupplierIntakeNavItem, withInvoiceDepositNavItem, withWorksitePhotosNavItem, withProspectionNavItem, withStockPurchasingNavItems, withEquipmentNavItem, withBudgetNavItem, withTasksNavItem, withMessagingNavItem, withPilotMissionNavItem, withPilotReviewNavItem, withFuelTicketNavItem, withCrmAutomationNavItems, withAssistantConnectorNavItems, withDocumentStudioNavItem, withPayrollPrepNavItem, withMarketingShopNavItems, withReservesNavItem, withSalesDashboardNavItem, withImprimerieNavItem } from "@/lib/navigation/nav-config"
import { getActiveNavCategoryId, groupNavItems } from "@/lib/navigation/nav-categories"
import { withModuleAccessNavView } from "@/lib/access/module-nav"
import { NavCategories } from "@/components/layout/NavCategories"
import type { Role } from "@prisma/client"

interface MobileNavUser {
  id: string
  name?: string | null
  email?: string | null
  image?: string | null
  role: Role
  companyId?: string | null
  messagingNavVisible?: boolean // 13/12/2026 : messagerie interne (drapeaux serveur + société)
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
  worksitePhotosNavVisible?: boolean
  fuelTicketNavVisible?: boolean
  prospectionNavVisible?: boolean
  stockPurchasingNavVisible?: boolean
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
  copilotVisible?: boolean // IA-1 : entrée « Assistant IA » sous « Dashboard »
}

/**
 * Éléments focalisables RÉELLEMENT rendus du tiroir : exclus sous un ancêtre `[hidden]` (catégorie repliée) ou `[inert]`,
 * et sans rectangle rendu. Tiroir masqué par le CSS (passage en ≥ md pendant qu'il est ouvert) ⇒ [] : le piège ne bloque
 * alors jamais Tab. Un groupe de boutons radio n'offre qu'un arrêt de tabulation : le bouton coché, sinon
 * le premier du groupe, comme le navigateur.
 */
export function focusableIn(root: HTMLElement): HTMLElement[] {
  if (root.getClientRects().length === 0 || root.closest("[inert]")) return []
  const selector = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
  const visible = Array.from(root.querySelectorAll<HTMLElement>(selector))
    .filter((el) => !el.closest("[hidden], [inert]") && el.getClientRects().length > 0)
  const radioStop = new Map<string, HTMLInputElement>()
  for (const el of visible) {
    if (!(el instanceof HTMLInputElement) || el.type !== "radio" || !el.name) continue
    const current = radioStop.get(el.name)
    if (!current || (el.checked && !current.checked)) radioStop.set(el.name, el)
  }
  return visible.filter((el) => !(el instanceof HTMLInputElement && el.type === "radio" && el.name) || radioStop.get(el.name) === el)
}


export function MobileNav({ user }: { user: MobileNavUser }) {
  const [open, setOpen] = useState(false)
  const pathname = usePathname()
  const navItems = withBudgetNavItem(withMarketingShopNavItems(withPayrollPrepNavItem(withDocumentStudioNavItem(withAssistantConnectorNavItems(withFuelTicketNavItem(withStockPurchasingNavItems(withProspectionNavItem(withHrDocumentNavItems(withEquipmentNavItem(withWorksitePhotosNavItem(withSupplierIntakeNavItem(withCrmAutomationNavItems(withBillingNavItems(withAccountingNavItem(withImprimerieNavItem(withInvoiceDepositNavItem(getNavItems(user.role), user.invoiceDepositNavVisible === true), user.imprimerieNavVisible === true), user.accountingNavVisible === true), user.billingNavVisible === true), user.crmNavVisible === true, user.automationNavVisible === true), user.supplierIntakeNavVisible === true), user.worksitePhotosNavVisible === true), user.equipmentNavVisible === true), user.hrDocumentsNavVisible === true, user.hrDocumentsManageNavVisible === true), user.prospectionNavVisible === true), user.stockPurchasingNavVisible === true), user.fuelTicketNavVisible === true), user.assistantNavVisible === true && user.assistantMenuReplaced !== true, user.connectorsNavVisible === true), user.documentStudioNavVisible === true), user.payrollPrepNavVisible === true), user.marketingShopNavVisible === true), user.budgetNavVisible === true)
  // Lot D V2 : composition de main (navItems, inchangée), puis entrées « Réserves » et « Indicateurs commerciaux » (visibilités serveur).
  // 13/12/2026 — « Tâches » : ajoutée en dernier (administrateur avec société), sans toucher aux compositions précédentes.
  const menuItems = withPilotReviewNavItem(withPilotMissionNavItem(withMessagingNavItem(withTasksNavItem(withSalesDashboardNavItem(withReservesNavItem(navItems, user.reservesNavVisible === true), user.salesDashboardNavVisible === true), (user.role === "ADMIN" || user.role === "SUPER_ADMIN") && !!user.companyId), user.messagingNavVisible === true), (user.role === "ADMIN" || user.role === "SUPER_ADMIN") && !!user.companyId), user.role === "SUPER_ADMIN")
  const activeHref = getActiveNavHref(menuItems, pathname)
  // Mêmes catégories que la Sidebar, regroupées APRÈS la composition des drapeaux.
  const grouped = groupNavItems(menuItems)
  const activeCategoryId = getActiveNavCategoryId(grouped, activeHref)
  // Accès délégués : entrées des modules cochés par le SUPER_ADMIN (liste calculée côté serveur) ; sans coche, vue inchangée.
  const view = withModuleAccessNavView(menuItems, user.moduleAccessKeys, pathname, { activeHref, grouped, activeCategoryId })
  const close = () => setOpen(false)
  const openButtonRef = useRef<HTMLButtonElement>(null)
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const drawerRef = useRef<HTMLDivElement>(null)
  /** Fermeture explicite (Échap, bouton Fermer, voile) : le focus revient au bouton d'ouverture. */
  const closeAndRestoreFocus = () => { setOpen(false); openButtonRef.current?.focus() }

  // Tiroir ouvert (modal) : focus sur « Fermer » ; Tab / Maj+Tab confinés au tiroir ; Échap referme et rend le focus
  // au bouton d'ouverture. Piège borné, sans dépendance : premier et dernier éléments focalisables visibles.
  useEffect(() => {
    if (!open) return
    closeButtonRef.current?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { setOpen(false); openButtonRef.current?.focus(); return }
      if (event.key !== "Tab" || !drawerRef.current) return
      const focusables = focusableIn(drawerRef.current)
      if (focusables.length === 0) return
      const first = focusables[0], last = focusables[focusables.length - 1]
      const current = document.activeElement
      if (event.shiftKey && (current === first || !drawerRef.current.contains(current))) { event.preventDefault(); last.focus() }
      else if (!event.shiftKey && (current === last || !drawerRef.current.contains(current))) { event.preventDefault(); first.focus() }
    }
    document.addEventListener("keydown", onKeyDown)
    return () => document.removeEventListener("keydown", onKeyDown)
  }, [open])

  return (
    <>
      {/* Hamburger button — visible on mobile only */}
      <button
        ref={openButtonRef}
        onClick={() => setOpen(true)}
        className="md:hidden inline-flex h-11 w-11 items-center justify-center rounded-xl text-pf-ink outline-none hover:bg-pf-primary/[0.08] focus-visible:ring-2 focus-visible:ring-pf-primary/60 transition-colors motion-reduce:transition-none"
        aria-label="Ouvrir le menu"
        aria-expanded={open}
      >
        <Menu className="h-5 w-5" aria-hidden="true" />
      </button>

      {/* Overlay */}
      {open && (
        <div
          className="fixed inset-0 z-40 bg-[rgb(14_17_33/0.45)]-[2px] md:hidden"
          onClick={closeAndRestoreFocus}
        />
      )}

      {/* Drawer : carte flottante, mêmes catégories et même pied que la Sidebar ; cibles tactiles de 44 px. */}
      {/* Fermé : hors de l'ordre de tabulation et des technologies d'assistance (inert + aria-hidden). */}
      <div
        className={cn(
          "fixed bottom-[max(0.5rem,env(safe-area-inset-bottom))] left-2 top-[max(0.5rem,env(safe-area-inset-top))] z-50 flex w-[19rem] max-w-[calc(100vw-1rem)] flex-col overflow-hidden [@media(max-height:640px)]:overflow-y-auto rounded-lg border border-pf-line bg-pf-card text-pf-ink transition-transform duration-300 ease-out motion-reduce:transition-none md:hidden",
          open ? "translate-x-0" : "-translate-x-[calc(100%+1rem)]"
        )}
        data-appearance-scope=""
        role="dialog"
        aria-modal={open ? true : undefined}
        aria-label="Menu de navigation"
        aria-hidden={open ? undefined : true}
        inert={!open}
        ref={drawerRef}
      >
        {/* Header */}
        <div className="flex h-16 shrink-0 items-center justify-between gap-2 pl-4 pr-2">
          <PlanificatorLogo subtitle="Planning d'équipes" />
          <button
            ref={closeButtonRef}
            onClick={closeAndRestoreFocus}
            className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-pf-muted outline-none transition-colors hover:bg-pf-primary/[0.08] hover:text-pf-ink focus-visible:ring-2 focus-visible:ring-pf-primary/60 motion-reduce:transition-none"
            aria-label="Fermer le menu"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Navigation */}
        <nav className="flex-1 overflow-y-auto [@media(max-height:640px)]:flex-none [@media(max-height:640px)]:overflow-visible px-3 pb-3" aria-label="Menu principal">
          {/* Un clic sur un lien ferme le menu (comportement existant conservé) ; replier une catégorie ne le ferme pas. */}
          <NavCategories categories={view.grouped.categories} activeHref={view.activeHref} activeCategoryId={view.activeCategoryId} navigationKey={pathname} onNavigate={close} touch assistantEntry={user.copilotVisible === true} />
        </nav>
      </div>
    </>
  )
}
