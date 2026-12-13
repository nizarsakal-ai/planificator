import { CompanySwitcher } from "@/components/layout/CompanySwitcher"
import { NotificationBell } from "@/components/notifications/NotificationBell"
import { MobileNav } from "@/components/layout/MobileNav"
import { SearchPalette } from "@/components/search/SearchPalette"
import { AccountMenu } from "@/components/layout/AccountMenu"
import { AppearanceSwitcher } from "@/components/appearance/AppearanceSwitcher"
import type { Role } from "@prisma/client"

interface NavbarUser {
  id: string
  name?: string | null
  email?: string | null
  image?: string | null
  companyLogo?: string | null
  companyName?: string | null
  /** Prénom et nom de la fiche employé liée au compte (layout). */
  displayName?: string | null
  role: Role
  companyId: string | null
  moduleAccessKeys?: string[]
  accountingNavVisible?: boolean
  imprimerieNavVisible?: boolean
  hrDocumentsNavVisible?: boolean
  hrDocumentsManageNavVisible?: boolean
  supplierIntakeNavVisible?: boolean
  invoiceDepositNavVisible?: boolean
  /** Lot D V2 : recherche globale (drapeau serveur + ADMIN/SUPER_ADMIN + société), calculée par le layout. */
  searchVisible?: boolean
}

export function Navbar({ user }: { user: NavbarUser }) {
  return (
    <header data-app-header="" className="h-14 bg-pf-card/90 border-b border-pf-line px-4 md:px-6 flex items-center justify-between shrink-0">
      {/* Hamburger (mobile) */}
      <MobileNav user={user} />

      {/* Spacer sur desktop */}
      <div className="hidden md:block" />

      {/* Actions */}
      <div className="flex items-center gap-2 sm:gap-3">
        {user.searchVisible === true && <SearchPalette />}
        <CompanySwitcher userId={user.id} companyId={user.companyId} />
        <NotificationBell />

        {/* Apparence : petite bascule à trois icônes (Clair, Sombre, Terre). */}
        <AppearanceSwitcher userId={user.id} compact />
        {/* Compte : nom et rôle, menu « Mon profil » / « Se déconnecter ». */}
        <AccountMenu user={user} />
      </div>
    </header>
  )
}
