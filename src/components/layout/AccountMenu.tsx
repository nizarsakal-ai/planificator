"use client"

import Link from "next/link"
import { signOut } from "next-auth/react"
import { Building2, ChevronDown, LogOut, User } from "@/components/icons/icones"
import { getInitials } from "@/lib/utils"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { ROLE_LABELS } from "@/lib/navigation/nav-config"
import type { Role } from "@prisma/client"

export interface AccountMenuUser {
  name?: string | null
  email?: string | null
  image?: string | null
  role: Role
  /** Prénom et nom de la fiche employé liée au compte (calculé par le layout) ; sinon le nom du compte, puis l'e-mail. */
  displayName?: string | null
  companyLogo?: string | null
  companyName?: string | null
}

/** Nom affiché : fiche employé, puis nom du compte (s'il n'est pas une adresse e-mail), puis e-mail. */
export function accountDisplayName(user: Pick<AccountMenuUser, "displayName" | "name" | "email">): string {
  const name = user.name?.trim()
  return user.displayName?.trim() || (name && !name.includes("@") ? name : "") || user.email || "Mon compte"
}

/**
 * Compte, en haut à droite de la barre : logo de la société (ou photo), nom et rôle. Un clic ouvre un menu avec
 * « Mon profil » et « Se déconnecter » (remplace le pied du menu latéral et du tiroir mobile).
 */
export function AccountMenu({ user }: { user: AccountMenuUser }) {
  const label = accountDisplayName(user)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Compte : ${label}`}
        className="flex items-center gap-2 rounded-md px-1.5 py-1 text-left outline-none transition-colors hover:bg-pf-primary/[0.08] focus-visible:ring-2 focus-visible:ring-pf-primary/60 data-[state=open]:bg-pf-primary/[0.08] motion-reduce:transition-none"
      >
        <Avatar data-company-logo-avatar={user.companyLogo ? "" : undefined} className={user.companyLogo ? "h-8 w-8 rounded-md border border-slate-200 bg-white p-0.5" : "h-8 w-8"}>
          <AvatarImage src={user.companyLogo ?? user.image ?? undefined} alt={user.companyLogo ? `Logo ${user.companyName ?? "de la société"}` : "Photo de profil"} className={user.companyLogo ? "object-contain bg-white" : undefined} />
          <AvatarFallback className="bg-pf-accent-soft text-xs font-bold text-pf-accent-ink">{getInitials(label)}</AvatarFallback>
        </Avatar>
        <span className="hidden min-w-0 sm:block">
          <span className="block max-w-[11rem] truncate text-xs font-semibold leading-tight text-pf-ink">{label}</span>
          <span className="block text-[11px] leading-tight text-pf-muted">{ROLE_LABELS[user.role]}</span>
        </span>
        <ChevronDown className="hidden h-3.5 w-3.5 text-pf-muted sm:block" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60 rounded-md border-pf-line bg-pf-card p-1.5 text-pf-ink">
        <DropdownMenuLabel className="px-2.5 py-2">
          <span className="block truncate text-sm font-semibold text-pf-ink">{label}</span>
          <span className="block text-xs font-normal text-pf-muted">{ROLE_LABELS[user.role]}{user.companyName ? ` · ${user.companyName}` : ""}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator className="bg-pf-line" />
        <DropdownMenuItem asChild className="cursor-pointer gap-2.5 rounded-[10px] px-2.5 py-2 text-sm">
          <Link href="/profil"><User className="h-4 w-4 text-pf-muted" aria-hidden="true" />Mon profil</Link>
        </DropdownMenuItem>
        {/* Lot 21 : entreprises du compte (bascule, création d'une autre). */}
        {user.role !== "CLIENT" && user.role !== "SUPER_ADMIN" && (
          <DropdownMenuItem asChild className="cursor-pointer gap-2.5 rounded-[10px] px-2.5 py-2 text-sm">
            <Link href="/mes-entreprises"><Building2 className="h-4 w-4 text-pf-muted" aria-hidden="true" />Mes entreprises</Link>
          </DropdownMenuItem>
        )}
        <DropdownMenuItem
          onSelect={() => { void signOut({ callbackUrl: "/login" }) }}
          className="cursor-pointer gap-2.5 rounded-[10px] px-2.5 py-2 text-sm"
        >
          <LogOut className="h-4 w-4 text-pf-muted" aria-hidden="true" />Se déconnecter
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
