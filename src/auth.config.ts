import type { NextAuthConfig } from "next-auth"
import type { JWT } from "next-auth/jwt"
import type { Session } from "next-auth"
import { refusLecturePageLotDParCacheDeNavigation } from "@/lib/reserves/garde-cache-sw"
import { isLegalPublicPath } from "@/lib/legal/legal-documents"

/**
 * Callbacks Edge-safe (pas de Prisma).
 * Le middleware (`NextAuth(authConfig).auth`) n’utilise que ce fichier :
 * sans jwt/session ici, `auth.user.role` reste undefined même si le JWT
 * et `/api/auth/session` (Node, auth.ts) exposent correctement le rôle.
 */
export async function edgeJwtCallback({
  token,
  user,
}: {
  token: JWT
  user?: { id?: string; role?: string; companyId?: string | null } | null
}): Promise<JWT> {
  if (user) {
    token.id = user.id as string
    token.role = user.role as JWT["role"]
    token.companyId = user.companyId ?? null
  }
  return token
}

export async function edgeSessionCallback({
  session,
  token,
}: {
  session: Session
  token: JWT
}): Promise<Session> {
  if (token) {
    session.user.id = token.id as string
    session.user.role = token.role as Session["user"]["role"]
    session.user.companyId = (token.companyId as string | null) ?? null
    // Accès délégués par module : rôle réel et coches de la fiche active (l'élévation éventuelle est appliquée par auth()).
    session.user.baseRole = token.role as Session["user"]["role"]
    session.user.moduleGrants = Array.isArray(token.moduleGrants) ? token.moduleGrants.filter((k): k is string => typeof k === "string") : []
  }
  return session
}

export function authorizedCallback({
  auth,
  request,
}: {
  auth: { user?: { role?: string } | null } | null
  request: { nextUrl: URL; method?: string; headers?: Headers }
}): boolean | Response {
  // Lot D : lecture d'une page privée D par le cache de navigation front-end de next-pwa (fetch du worker « swe-worker »)
  // refusée à la source, avant toute autre règle ; aucun autre effet (voir src/lib/reserves/garde-cache-sw.ts).
  const refusLotD = refusLecturePageLotDParCacheDeNavigation(request)
  if (refusLotD) return refusLotD
  const { nextUrl } = request
  const isLoggedIn = !!auth?.user
  const role = auth?.user?.role as string | undefined
  const pathname = nextUrl.pathname

  // Lot 2a juridique : pages légales publiques, connecté ou non, sans redirection (stores et RGPD : lien toujours accessible).
  if (isLegalPublicPath(pathname)) return true

  // SEO : la page d'accueil est publique (exactement « / »). Un visiteur connecté en est redirigé par la page elle-même
  // selon son rôle ; sans cette règle, tout visiteur (et tout robot d'indexation) était renvoyé vers /login.
  if (pathname === "/") return true

  // Planificator Pilote, lot S5 : page de vente, exactement « /pilote », publique connecté ou non.
  if (pathname === "/pilote") return true

  // Heures RH, lot 3 : écran de la tablette de pointage, exactement « /tablette ». Public, connecté ou non, sans
  // redirection : la seule autorité est le jeton de la tablette (cookie), vérifié par la page et par son action ;
  // 404 si HR_ATTENDANCE_ENABLED est absent.
  if (pathname === "/tablette") return true

  // ── Routes publiques ────────────────────────────────────────────────
  if (
    pathname.startsWith("/login") ||
    pathname.startsWith("/inscription") ||
    pathname.startsWith("/invitation") ||
    pathname.startsWith("/reinitialiser") ||
    pathname.startsWith("/mot-de-passe-oublie") ||
    // Lot C1 : page publique de signature de devis (jeton = seule autorité ; 404 si BILLING_COMPLETE_ENABLED est absent).
    pathname.startsWith("/devis-signature/")
  ) {
    if (isLoggedIn && !pathname.startsWith("/devis-signature/")) {
      const destination =
        role === "SUPER_ADMIN"
          ? "/super-admin/entreprises"
          : role === "CLIENT"
            ? "/mes-chantiers"
            : "/dashboard"
      return Response.redirect(new URL(destination, nextUrl))
    }
    return true
  }

  // ── Routes Super Admin ──────────────────────────────────────────────
  if (pathname.startsWith("/super-admin")) {
    if (!isLoggedIn) return false
    return role === "SUPER_ADMIN"
  }

  // ── Portail client ──────────────────────────────────────────────────
  if (pathname.startsWith("/mes-chantiers")) {
    if (!isLoggedIn) return false
    return role === "CLIENT"
  }

  // ── Toutes les autres routes : connexion obligatoire ────────────────
  if (!isLoggedIn) return false

  // Empêcher les clients d'accéder au dashboard interne
  if (role === "CLIENT" && pathname.startsWith("/dashboard")) {
    return Response.redirect(new URL("/mes-chantiers", nextUrl))
  }

  return true
}

// Configuration Edge-compatible (sans import Prisma)
// Utilisée par le middleware — tourne dans le runtime Edge de Next.js
export const authConfig: NextAuthConfig = {
  pages: {
    signIn: "/login",
    error: "/login",
  },
  session: {
    strategy: "jwt",
  },
  callbacks: {
    authorized: authorizedCallback,
    jwt: edgeJwtCallback,
    session: edgeSessionCallback,
  },
  providers: [], // Providers définis dans auth.ts (Node.js uniquement)
}
