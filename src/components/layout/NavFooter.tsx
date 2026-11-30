"use client"

import { signOut } from "next-auth/react"
import { LogOut } from "lucide-react"
import { cn, getInitials } from "@/lib/utils"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { AppearanceSwitcher } from "@/components/appearance/AppearanceSwitcher"
import { NavItemLink } from "@/components/layout/NavCategories"
import { ROLE_LABELS, type NavItem } from "@/lib/navigation/nav-config"
import type { Role } from "@prisma/client"

/**
 * Pied commun Sidebar / MobileNav : entrées du pied (« Mon profil », même lien et même libellé), bascule « Apparence »
 * à trois positions (Clair, Sombre, Terre), puis carte d'identité avec Déconnexion. Affichage seulement.
 */
export function NavFooter({
  user, items, activeHref, onNavigate, touch = false,
}: {
  user: { id: string; name?: string | null; email?: string | null; image?: string | null; role: Role }
  items: readonly NavItem[]
  activeHref: string | null
  onNavigate?: () => void
  touch?: boolean
}) {
  return (
    <div className="shrink-0 space-y-2.5 border-t border-pf-line px-3 pb-3 pt-3">
      {items.map((item) => (
        <NavItemLink key={item.href} item={item} active={item.href === activeHref} onNavigate={onNavigate} touch={touch} />
      ))}
      <AppearanceSwitcher userId={user.id} touch={touch} />
      <div className="flex items-center gap-2.5 rounded-[16px] border border-pf-line bg-pf-bg2/60 p-2.5">
        <Avatar className="h-[34px] w-[34px] shrink-0">
          <AvatarImage src={user.image ?? undefined} />
          <AvatarFallback className="bg-pf-accent-soft text-xs font-bold text-pf-accent-ink">
            {getInitials(user.name ?? user.email ?? "?")}
          </AvatarFallback>
        </Avatar>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-semibold text-pf-ink">{user.name ?? user.email}</p>
          <p className="truncate text-[11.5px] text-pf-muted">{ROLE_LABELS[user.role]}</p>
        </div>
        <button
          type="button"
          onClick={() => signOut({ callbackUrl: "/login" })}
          aria-label="Déconnexion"
          title="Déconnexion"
          className={cn(
            "inline-flex shrink-0 items-center justify-center rounded-[10px] text-pf-muted outline-none transition-colors",
            "hover:bg-pf-primary/[0.08] hover:text-pf-ink focus-visible:ring-2 focus-visible:ring-pf-primary/60 motion-reduce:transition-none",
            touch ? "h-11 w-11" : "h-8 w-8",
          )}
        >
          <LogOut className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  )
}
