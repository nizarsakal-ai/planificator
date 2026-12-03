/**
 * Accès délégués par module — présentation de la session (serveur uniquement).
 *
 * Un compte EMPLOYEE ou TEAM_LEADER qui détient la coche d'un module voit sa session présentée comme ADMIN sur les SEULES
 * routes de ce module (catalogue : module-catalog.ts). Le rôle réel reste lisible dans `user.baseRole`.
 *
 * La route vient du contexte de rendu de Next (chemin du fichier de page ou de route, jamais d'un en-tête ni d'une entrée
 * client). Route inconnue, contexte absent ou erreur ⇒ aucune élévation (repli fermé). L'élévation ne produit jamais
 * SUPER_ADMIN : tout contrôle « SUPER_ADMIN » reste hors de portée d'un accès délégué.
 *
 * Limite connue, assumée : une Server Action s'exécute dans le contexte de la page qui l'appelle. Les pages et les routes
 * d'API sont cloisonnées par module ; une action, elle, est autorisée dès que la page appelante relève d'un module coché.
 */
import { workAsyncStorage } from "next/dist/server/app-render/work-async-storage.external"
import { GRANTABLE_ROLES, normalizeRoute, routeGranted, sanitizeModuleKeys } from "./module-catalog"

export interface ModuleSessionUser {
  role?: string | null
  baseRole?: string | null
  companyId?: string | null
  moduleGrants?: readonly string[] | null
}

/** Route en cours de rendu (ex. « /factures/[id] », « /api/pdf/facture/[id] ») ; `null` hors d'une requête Next. */
export function currentRoute(): string | null {
  try {
    const route = workAsyncStorage.getStore()?.route
    return typeof route === "string" && route ? normalizeRoute(route) : null
  } catch {
    return null
  }
}

/** Rôle réel de la session (avant toute élévation par module). */
export function baseRoleOf(user: ModuleSessionUser | null | undefined): string | null {
  return user?.baseRole ?? user?.role ?? null
}

/** Logique pure : rôle à présenter sur cette route. */
export function effectiveRoleForRoute(user: ModuleSessionUser, route: string | null): string | null {
  const base = baseRoleOf(user)
  if (!base || !GRANTABLE_ROLES.includes(base) || !user.companyId) return base
  return routeGranted(route, sanitizeModuleKeys(user.moduleGrants ?? [])) ? "ADMIN" : base
}

/** Session présentée aux gardes : copie avec `role` élevé si la route relève d'un module coché, sinon inchangée. */
export function presentSessionForRoute<S extends { user?: ModuleSessionUser | null } | null>(session: S, route: string | null): S {
  const user = session?.user
  if (!session || !user) return session
  const base = baseRoleOf(user)
  const role = effectiveRoleForRoute(user, route)
  if (role === user.role && user.baseRole === base) return session
  return { ...session, user: { ...user, role, baseRole: base } }
}

/** `true` si la session est un accès délégué (rôle présenté ADMIN, rôle réel EMPLOYEE ou TEAM_LEADER). */
export function isDelegatedSession(user: ModuleSessionUser | null | undefined): boolean {
  const base = baseRoleOf(user)
  return !!user && !!base && user.role !== base
}
