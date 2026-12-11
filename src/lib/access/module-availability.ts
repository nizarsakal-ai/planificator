/**
 * Accès délégués par module — modules réellement disponibles pour une société (serveur uniquement).
 * Mêmes drapeaux serveur que le menu du tableau de bord : un module désactivé n'est ni proposé à la coche, ni affiché.
 */
import { isAccountingModuleEnabled } from "@/lib/accounting/accounting-feature-flag"
import { isBillingCompleteEnabled } from "@/lib/billing/billing-feature-flag"
import { isWorksitePhotosEnabled } from "@/lib/worksite-photos/feature-flag"
import { isStockPurchasingEnabled } from "@/lib/stock/stock-feature-flag"
import { isWorksiteBudgetEnabled } from "@/lib/budget/budget-feature-flag"
import { isEquipmentRentalEnabled } from "@/lib/equipment/equipment-feature-flag"
import { isCrmEnabled } from "@/lib/crm/crm-feature-flag"
import { isAutomationsEnabled } from "@/lib/automation/automation-feature-flag"
import { isAssistantEnabledForCompany } from "@/lib/assistant/assistant-feature-flag"
import { isConnectorCenterEnabledForCompany } from "@/lib/connectors/connector-feature-flag"
import { isDocumentStudioEnabled } from "@/lib/document-studio/studio-feature-flag"
import { isPayrollPrepEnabledForCompany } from "@/lib/payroll-prep/prepay-feature-flag"
import { isHrHoursEnabled } from "@/lib/hr-hours/hr-hours-feature-flag"
import { isMarketingShopEnabledForCompany } from "@/lib/marketing-shop/marketing-shop-feature-flag"
import { isWorksiteReservesEnabled } from "@/lib/reserves/reserves-feature-flag"
import { isSalesDashboardEnabled } from "@/lib/sales-dashboard/sales-feature-flag"
import { imprimerieProductionMenuVisible } from "@/lib/imprimerie/production"
import { isVehiclesV3Enabled } from "@/lib/vehicules/v3/v3-feature-flag"
import { MODULE_CATALOG, MODULE_KEYS } from "./module-catalog"

/** Modules soumis à un drapeau serveur ; tout module absent de cette table est toujours disponible. */
function flaggedModules(companyId: string): Record<string, boolean> {
  const billing = isBillingCompleteEnabled()
  const accounting = isAccountingModuleEnabled()
  return {
    "propositions": isAssistantEnabledForCompany(companyId),
    "photos-engins": isWorksitePhotosEnabled(),
    "ticket-carburant": isVehiclesV3Enabled(),
    "stock-achats": isStockPurchasingEnabled(),
    "materiel": isEquipmentRentalEnabled(),
    "reserves": isWorksiteReservesEnabled(),
    "imprimerie": imprimerieProductionMenuVisible({ role: "ADMIN", companyId }),
    "pre-paie": isPayrollPrepEnabledForCompany(companyId),
    "planning-horaire": isHrHoursEnabled(),
    "documents-rh": process.env.HR_DOCUMENTS_ENABLED === "true",
    "pipeline-commercial": isCrmEnabled(),
    "indicateurs-commerciaux": isSalesDashboardEnabled(),
    "marketing-boutique": isMarketingShopEnabledForCompany(companyId),
    "devis": billing,
    "bons": billing,
    "factures-fournisseurs": accounting,
    "comptabilite": accounting,
    "budgets": isWorksiteBudgetEnabled(),
    "automatisations": isAutomationsEnabled(),
    "connecteurs": isConnectorCenterEnabledForCompany(companyId),
    "studio-documents": isDocumentStudioEnabled(),
  }
}

export function availableModuleKeys(companyId: string | null | undefined): string[] {
  if (!companyId) return []
  let flags: Record<string, boolean>
  try { flags = flaggedModules(companyId) } catch { return [] }
  return MODULE_KEYS.filter((key) => flags[key] !== false)
}

/** Options de la liste à cocher pour une société : modules disponibles, sans données de routage. */
export function moduleOptionsFor(companyId: string | null | undefined) {
  const available = new Set(availableModuleKeys(companyId))
  return MODULE_CATALOG.filter((m) => available.has(m.key)).map(({ key, label, hint, category }) => ({ key, label, hint, category }))
}
