import { CompanySwitcher } from "@/components/layout/CompanySwitcher"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { getInitials } from "@/lib/utils"
import { NotificationBell } from "@/components/notifications/NotificationBell"
import { MobileNav } from "@/components/layout/MobileNav"
import { SearchPalette } from "@/components/search/SearchPalette"
import type { Role } from "@prisma/client"

interface NavbarUser {
  id: string
  name?: string | null
  email?: string | null
  image?: string | null
  companyLogo?: string | null
  companyName?: string | null
  role: Role
  companyId: string | null
  accountingNavVisible?: boolean
  imprimerieNavVisible?: boolean
  hrDocumentsNavVisible?: boolean
  hrDocumentsManageNavVisible?: boolean
  supplierIntakeNavVisible?: boolean
  /** Lot D V2 : recherche globale (drapeau serveur + ADMIN/SUPER_ADMIN + société), calculée par le layout. */
  searchVisible?: boolean
}

export function Navbar({ user }: { user: NavbarUser }) {
  return (
    <header data-app-header="" className="h-14 bg-pf-card/70 backdrop-blur-md border-b border-pf-line px-4 md:px-6 flex items-center justify-between shrink-0">
      {/* Hamburger (mobile) */}
      <MobileNav user={user} />

      {/* Spacer sur desktop */}
      <div className="hidden md:block" />

      {/* Actions */}
      <div className="flex items-center gap-3">
        {user.searchVisible === true && <SearchPalette />}
        <CompanySwitcher userId={user.id} companyId={user.companyId} />
        <NotificationBell />

        {/* Avatar */}
        <div className="flex items-center gap-2">
          <Avatar data-company-logo-avatar={user.companyLogo ? "" : undefined} className={user.companyLogo ? "h-8 w-8 rounded-md border border-slate-200 bg-white p-0.5" : "h-7 w-7"}>
            <AvatarImage src={user.companyLogo ?? user.image ?? undefined} alt={user.companyLogo ? `Logo ${user.companyName ?? "de la société"}` : "Photo de profil"} className={user.companyLogo ? "object-contain bg-white" : undefined} />
            <AvatarFallback className="bg-pf-accent-soft text-pf-accent-ink text-xs font-bold">
              {getInitials(user.name ?? user.email ?? "?")}
            </AvatarFallback>
          </Avatar>
          <div className="hidden sm:block">
            <p className="text-xs font-semibold text-pf-ink leading-tight">
              {user.name ?? user.email}
            </p>
          </div>
        </div>
      </div>
    </header>
  )
}
