import { resolveHrDocumentNavigation } from "@/lib/hr-documents/navigation"
import { resolveSupplierIntakeAccess } from "@/lib/supplier-intake/access"
import { resolveInvoiceDepositAccess } from "@/lib/invoice-import/deposit-access"
import { CompanyBrand } from "@/components/company/CompanyBrand"
import { prisma } from "@/lib/prisma"
import { companyLogoDisplaySrc } from "@/lib/company-logo"
import { auth } from "@/auth"
import { redirect } from "next/navigation"
import { Sidebar } from "@/components/layout/Sidebar"
import { Navbar } from "@/components/layout/Navbar"
import { InstallPrompt } from "@/components/pwa/InstallPrompt"
import { CopilotPanel } from "@/components/copilot/CopilotPanel"
import { copilotConfig } from "@/lib/copilot/copilot-config"
import { isCopilotRoleAllowed } from "@/lib/copilot/copilot-roles"
import { isAccountingModuleEnabled } from "@/lib/accounting/accounting-feature-flag"
import { isAccountingNavVisible } from "@/lib/accounting/access/accounting-access.core"
import { isBillingCompleteEnabled } from "@/lib/billing/billing-feature-flag"
import { isWorksitePhotosEnabled } from "@/lib/worksite-photos/feature-flag"
import { isProspectionNavVisible, isProspectionWatchEnabled } from "@/lib/prospection/prospection-feature-flag"
import { isStockPurchasingEnabled } from "@/lib/stock/stock-feature-flag"
import { isWorksiteBudgetEnabled } from "@/lib/budget/budget-feature-flag"
import { isEquipmentRentalEnabled } from "@/lib/equipment/equipment-feature-flag"
import { isVehiclesV3Enabled } from "@/lib/vehicules/v3/v3-feature-flag"
import { isCrmEnabled } from "@/lib/crm/crm-feature-flag"
import { isAutomationsEnabled } from "@/lib/automation/automation-feature-flag"
import { isAssistantEnabledForCompany } from "@/lib/assistant/assistant-feature-flag"
import { copilotAdminGuard, rulesSourceGuard } from "@/lib/copilot/copilot-guards"
import { resolveCopilotTabs } from "@/lib/copilot/copilot-tabs"
import { isAssistantMenuReplaced } from "@/lib/navigation/assistant-entry"
import { isConnectorCenterEnabledForCompany } from "@/lib/connectors/connector-feature-flag"
import { isDocumentStudioEnabled } from "@/lib/document-studio/studio-feature-flag"
import { isPayrollPrepEnabledForCompany } from "@/lib/payroll-prep/prepay-feature-flag"
import { isHrHoursEnabled } from "@/lib/hr-hours/hr-hours-feature-flag"
import { isHrMessagingEnabled } from "@/lib/hr-hours/hr-messaging-feature-flag"
import { isMarketingShopEnabledForCompany } from "@/lib/marketing-shop/marketing-shop-feature-flag"
import { isWorksiteReservesEnabled } from "@/lib/reserves/reserves-feature-flag"
import { isSalesDashboardEnabled } from "@/lib/sales-dashboard/sales-feature-flag"
import { isGlobalSearchEnabled } from "@/lib/search/search-feature-flag"
import { imprimerieProductionMenuVisible } from "@/lib/imprimerie/production"
import { availableModuleKeys } from "@/lib/access/module-availability"
import { hasModuleGrant } from "@/lib/access/module-grants"
import { MODULE_TICKET_CARBURANT } from "@/lib/access/module-catalog"
import type { Role } from "@prisma/client"

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const session = await auth()

  if (!session?.user) redirect("/login")

  // Rôle RÉEL de l'appartenance : le menu ne dépend pas de la page affichée (sur une route d'un module coché, la session
  // est présentée ADMIN ; voir src/lib/access/module-session.ts).
  const role = (session.user.baseRole ?? session.user.role) as Role
  const companyId = session.user.companyId
  // Les clients ont leur propre portail
  if (role === "CLIENT") redirect("/mes-chantiers")

  // Rôle et société ACTIFS issus de la session (résolus par l'appartenance multi-société dans le callback JWT)
  // Lien « Comptabilité » : affichage seulement (flag lu côté serveur) ; la page applique sa propre garde.
  const accountingNavVisible = isAccountingNavVisible({
    enabled: isAccountingModuleEnabled(),
    role,
    companyId,
  })
  // Lien « Devis » (Lot C) : drapeau serveur + rôle ADMIN/SUPER_ADMIN + société ; affichage seulement.
  const billingNavVisible = isBillingCompleteEnabled() && (role === "ADMIN" || role === "SUPER_ADMIN") && !!companyId
  const supplierIntakeNavVisible = !!(await resolveSupplierIntakeAccess())
  // Dépôt délégué de factures clients (SPEC-INVOICE-IMPORT-001 §12) : habilitation résolue côté serveur ; affichage seulement.
  const invoiceDepositNavVisible = !!(await resolveInvoiceDepositAccess())
  // Photos d'engins (SPEC-WORKSITE-PHOTOS-001) : drapeau serveur + rôle interne + société ; affichage seulement.
  const worksitePhotosNavVisible = isWorksitePhotosEnabled() && ["EMPLOYEE", "TEAM_LEADER", "ADMIN", "SUPER_ADMIN"].includes(role) && !!companyId
  // Opportunités (veille prospection V1) : drapeau serveur + SUPER_ADMIN + société ; affichage seulement.
  const prospectionNavVisible = isProspectionNavVisible({ enabled: isProspectionWatchEnabled(), role, companyId })
  // Stocks et achats (Lot A V2) : drapeau serveur + rôle ADMIN/SUPER_ADMIN + société ; affichage seulement.
  const stockPurchasingNavVisible = isStockPurchasingEnabled() && (role === "ADMIN" || role === "SUPER_ADMIN") && !!companyId
  // Matériel et location (Lot B V2) : même règle d'affichage, drapeau distinct.
  const budgetNavVisible = isWorksiteBudgetEnabled() && (role === "ADMIN" || role === "SUPER_ADMIN") && !!companyId
  const equipmentNavVisible = isEquipmentRentalEnabled() && (role === "ADMIN" || role === "SUPER_ADMIN") && !!companyId
  // Ticket carburant / péage : chauffeur attitré d'un camion actif, ou accès « tous véhicules » (ADMIN / SUPER_ADMIN,
  // ou coche « Ticket carburant / péage » relue en base) avec au moins un camion actif ; affichage seulement.
  const fuelTicketRole = isVehiclesV3Enabled() && !!companyId && ["EMPLOYEE", "TEAM_LEADER", "ADMIN", "SUPER_ADMIN"].includes(role)
  const fuelTicketAnyTruck = fuelTicketRole && (role === "ADMIN" || role === "SUPER_ADMIN"
    || await hasModuleGrant(prisma, session.user.id, companyId, [MODULE_TICKET_CARBURANT]))
  const fuelTicketNavVisible = fuelTicketRole
    && (await prisma.truck.count({ where: { companyId, active: true, archivedAt: null, ...(fuelTicketAnyTruck ? {} : { chauffeur: { userId: session.user.id, companyId, active: true } }) } }).catch(() => 0)) > 0
  // Lot E V2 : opportunités CRM et automatisations ; même règle d'affichage, drapeaux distincts.
  const crmNavVisible = isCrmEnabled() && (role === "ADMIN" || role === "SUPER_ADMIN") && !!companyId
  const automationNavVisible = isAutomationsEnabled() && (role === "ADMIN" || role === "SUPER_ADMIN") && !!companyId
  // Lot F V2 : assistant et centre de connecteurs ; société active exactement égale à la cible de chaque module (même
  // lecture que sa garde, côté serveur seulement) ; rôle ADMIN/SUPER_ADMIN. Affichage seulement : pages et actions refusent.
  const assistantNavVisible = isAssistantEnabledForCompany(companyId) && (role === "ADMIN" || role === "SUPER_ADMIN")
  const connectorsNavVisible = isConnectorCenterEnabledForCompany(companyId) && (role === "ADMIN" || role === "SUPER_ADMIN")
  // Lot G V2 : Document Studio ; même règle d'affichage, drapeau distinct.
  const documentStudioNavVisible = isDocumentStudioEnabled() && (role === "ADMIN" || role === "SUPER_ADMIN") && !!companyId
  // Lot H V2 : pré-paie ; drapeau strict ET société active exactement égale à la société pilote (configuration serveur
  // partagée avec la garde H) ; rôle ADMIN/SUPER_ADMIN. Affichage seulement : pages, actions et export refusent côté serveur.
  const payrollPrepNavVisible = isPayrollPrepEnabledForCompany(companyId) && (role === "ADMIN" || role === "SUPER_ADMIN")
  // Heures RH, lot 1 : planning horaire ; même règle d'affichage, drapeau distinct. Affichage seulement (voir moduleAccessKeys).
  const hrHoursNavVisible = isHrHoursEnabled() && (role === "ADMIN" || role === "SUPER_ADMIN") && !!companyId
  // Lot I V2 : marketing et boutique ; société active exactement égale à la société pilote d'un module activé (même cible
  // que la garde I, lue côté serveur seulement) ; rôle ADMIN/SUPER_ADMIN. Affichage seulement : pages et actions refusent.
  const marketingShopNavVisible = isMarketingShopEnabledForCompany(companyId) && (role === "ADMIN" || role === "SUPER_ADMIN")
  // Lot D V2 : réserves, indicateurs commerciaux et recherche globale ; même règle d'affichage, drapeaux distincts (désactivés par défaut).
  const reservesNavVisible = isWorksiteReservesEnabled() && (role === "ADMIN" || role === "SUPER_ADMIN") && !!companyId
  const salesDashboardNavVisible = isSalesDashboardEnabled() && (role === "ADMIN" || role === "SUPER_ADMIN") && !!companyId
  // 13/12/2026 — « Messagerie » dans le menu : drapeaux du lot et société ; la page vérifie elle-même la fiche salarié.
  const messagingNavVisible = isHrMessagingEnabled() && !!companyId
  const searchVisible = isGlobalSearchEnabled() && (role === "ADMIN" || role === "SUPER_ADMIN") && !!companyId
  // IA-1 : copilote en lecture seule ; drapeau + société cible + clé + quota valides, rôle ADMIN/SUPER_ADMIN. Affichage seulement.
  // IA-6 : rôles ouverts par COPILOT_ROLES (administration seule par défaut) ; public du panneau selon le rôle.
  const copilotVisible = isCopilotRoleAllowed(role) && copilotConfig(companyId) !== null
  const copilotAudience = role === "TEAM_LEADER" ? "team" : role === "EMPLOYEE" ? "employee" : "admin"
  // Onglets du panneau (étape 2) décidés par le SERVEUR, une garde distincte par source : Propositions = garde de la route
  // /assistant (lot F) ; Journal = au moins une source autorisée pour un administrateur du tenant. Affichage seulement :
  // les routes /api/assistant/propositions et /api/assistant/journal refont leurs gardes.
  const copilotTabs = copilotVisible
    ? resolveCopilotTabs({ copilotVisible, rules: await rulesSourceGuard(), copilotAdmin: await copilotAdminGuard() })
    : []
  // Étape 3 (drapeau ASSISTANT_MENU_CONSOLIDATED, absent par défaut) : l'entrée « Propositions » du menu n'est retirée que si
  // l'onglet Propositions est servi (mêmes gardes serveur) ; sinon composition inchangée. Affichage seulement.
  const assistantMenuReplaced = isAssistantMenuReplaced(copilotTabs)
  const company = companyId ? await prisma.company.findUnique({
    where: { id: companyId }, select: { name: true, logoUrl: true },
  }) : null
  // Nom affiché dans le compte (barre du haut) : prénom et nom de la fiche employé liée au compte, dans la société
  // active ; à défaut, le nom du compte, puis l'e-mail (voir accountDisplayName). Lecture seule, filtrée par tenant.
  const employeeName = companyId ? await prisma.employee.findFirst({
    where: { userId: session.user.id, companyId }, select: { firstName: true, lastName: true },
  }).catch(() => null) : null
  // Sinon, le nom enregistré sur le compte (lu en base : le nom de la session n'est pas rafraîchi après « Mon profil »).
  const accountName = employeeName ? null : await prisma.user.findUnique({
    where: { id: session.user.id }, select: { name: true },
  }).catch(() => null)
  const displayName = employeeName
    ? `${employeeName.firstName} ${employeeName.lastName}`.trim()
    : accountName?.name?.trim() || null
  // Correctif #418 : adresse courte d'affichage, jamais la data URL dans la charge RSC de la coquille (voir companyLogoDisplaySrc).
  const companyLogo = companyLogoDisplaySrc(company?.logoUrl)
  const hrNavigation = await resolveHrDocumentNavigation()
  const imprimerieNavVisible = imprimerieProductionMenuVisible({ role, companyId })
  // Accès délégués : modules cochés pour la fiche ET disponibles pour la société ; affichage seulement.
  const availableModules = new Set(availableModuleKeys(companyId))
  const moduleAccessKeys = (role === "EMPLOYEE" || role === "TEAM_LEADER")
    ? (session.user.moduleGrants ?? []).filter((key) => availableModules.has(key))
    // Heures RH, lot 1 : l'entrée « Planning horaire » des administrateurs passe par le même mécanisme d'affichage que les
    // modules cochés (la chaîne de composition du menu, figée par ses tests, reste inchangée).
    : hrHoursNavVisible ? ["planning-horaire"] : []
  const user = { ...hrNavigation, ...session.user, role, companyId, messagingNavVisible, moduleAccessKeys, accountingNavVisible, billingNavVisible, supplierIntakeNavVisible, invoiceDepositNavVisible, worksitePhotosNavVisible, prospectionNavVisible, stockPurchasingNavVisible, equipmentNavVisible, budgetNavVisible, fuelTicketNavVisible, companyLogo, companyName: company?.name, displayName, documentStudioNavVisible, payrollPrepNavVisible, marketingShopNavVisible, crmNavVisible, automationNavVisible, assistantNavVisible, connectorsNavVisible, reservesNavVisible, salesDashboardNavVisible, searchVisible, copilotVisible, imprimerieNavVisible, assistantMenuReplaced }

  return (
    <div data-app-backdrop="" className="pf-backdrop flex h-screen overflow-hidden">
      <Sidebar user={user} />
      <div className="flex flex-col flex-1 overflow-hidden">
        <Navbar user={user} />
        <main data-app-shell="" className="flex-1 overflow-y-auto p-4 md:p-6">
          {company && <CompanyBrand name={company.name} logo={companyLogo} />}
          {children}
        </main>
      </div>
      <InstallPrompt />
      {copilotVisible && <CopilotPanel audience={copilotAudience} tabs={copilotTabs} />}
    </div>
  )
}
