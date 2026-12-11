/**
 * Accès délégués par module — entrées de menu (affichage seulement, importable côté client).
 * Pour chaque module coché ET disponible (liste calculée côté serveur), les entrées du menu ADMIN correspondantes sont
 * ajoutées au menu de la personne. La visibilité dans le menu n'est jamais une autorisation : chaque page revérifie.
 */
import { Receipt } from "lucide-react"
import {
  getNavItems, withAccountingNavItem, withAssistantConnectorNavItems, withBillingNavItems, withBudgetNavItem,
  withCrmAutomationNavItems, withDocumentStudioNavItem, withEquipmentNavItem, withHrDocumentNavItems, withImprimerieNavItem,
  withMarketingShopNavItems, withPayrollPrepNavItem, withHrHoursNavItem, withReservesNavItem, withSalesDashboardNavItem,
  withStockPurchasingNavItems, withWorksitePhotosNavItem, withFuelTicketNavItem, type NavItem,
} from "@/lib/navigation/nav-config"
import { getActiveNavHref } from "@/lib/navigation/nav-config"
import { getActiveNavCategoryId, groupNavItems, type GroupedNav, type NavCategoryId } from "@/lib/navigation/nav-categories"
import { moduleByKey } from "./module-catalog"

/** Suivi comptable des factures fournisseurs, pour qui détient la coche sans avoir toute la comptabilité. */
export const SUPPLIER_LEDGER_NAV_ITEM: NavItem = { label: "Suivi factures fournisseurs", href: "/comptabilite/fournisseurs", icon: Receipt }

/** Toutes les entrées du menu ADMIN, tous modules ouverts (réserve où piocher les entrées des modules cochés). */
function adminNavPool(): NavItem[] {
  let items = getNavItems("ADMIN")
  items = withImprimerieNavItem(items, true)
  items = withAccountingNavItem(items, true)
  items = withBillingNavItems(items, true)
  items = withCrmAutomationNavItems(items, true, true)
  items = withWorksitePhotosNavItem(items, true)
  items = withEquipmentNavItem(items, true)
  items = withHrDocumentNavItems(items, false, true)
  items = withStockPurchasingNavItems(items, true)
  items = withAssistantConnectorNavItems(items, true, true)
  items = withDocumentStudioNavItem(items, true)
  items = withPayrollPrepNavItem(items, true)
  items = withHrHoursNavItem(items, true)
  items = withMarketingShopNavItems(items, true)
  items = withBudgetNavItem(items, true)
  items = withReservesNavItem(items, true)
  items = withSalesDashboardNavItem(items, true)
  items = withFuelTicketNavItem(items, true)
  return [...items, SUPPLIER_LEDGER_NAV_ITEM]
}

/**
 * Menu de la personne + entrées des modules cochés. Une entrée de même adresse remplace celle du rôle (« Mes chantiers »
 * devient « Chantiers ») ; les autres sont insérées avant « Mon profil ». Sans coche : liste inchangée.
 */
export function withModuleAccessNavItems(items: readonly NavItem[], grantedKeys: readonly string[] | null | undefined): NavItem[] {
  const result = [...items]
  if (!grantedKeys || grantedKeys.length === 0) return result
  const hrefs = new Set(grantedKeys.flatMap((key) => moduleByKey(key)?.navHrefs ?? []))
  if (hrefs.size === 0) return result
  // « Comptabilité » cochée : son menu mène déjà au suivi des factures fournisseurs.
  if (hrefs.has("/comptabilite")) hrefs.delete(SUPPLIER_LEDGER_NAV_ITEM.href)
  for (const entry of adminNavPool()) {
    if (!hrefs.has(entry.href)) continue
    const existing = result.findIndex((item) => item.href === entry.href)
    if (existing >= 0) { result[existing] = entry; continue }
    const profile = result.findIndex((item) => item.href === "/profil")
    result.splice(profile < 0 ? result.length : profile, 0, entry)
  }
  return result
}

export interface NavView { activeHref: string | null; grouped: GroupedNav; activeCategoryId: NavCategoryId | null }

/** Vue du menu (catégories, entrée active) avec les modules cochés ; sans coche, la vue d'origine est rendue telle quelle. */
export function withModuleAccessNavView(items: readonly NavItem[], grantedKeys: readonly string[] | null | undefined, pathname: string, base: NavView): NavView {
  if (!grantedKeys || grantedKeys.length === 0) return base
  const accessItems = withModuleAccessNavItems(items, grantedKeys)
  const activeHref = getActiveNavHref(accessItems, pathname)
  const grouped = groupNavItems(accessItems)
  return { activeHref, grouped, activeCategoryId: getActiveNavCategoryId(grouped, activeHref) }
}
