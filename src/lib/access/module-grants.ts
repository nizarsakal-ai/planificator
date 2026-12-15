/**
 * Accès délégués par module — lecture et écriture des coches (serveur uniquement).
 * Toute erreur de lecture (table absente, base indisponible) ⇒ aucune coche (repli fermé), jamais une connexion cassée.
 */
import type { Prisma, PrismaClient } from "@prisma/client"
import { GRANTABLE_ROLES, grantableKeysForRole, sanitizeModuleKeys } from "./module-catalog"

type Reader = Pick<PrismaClient, "employeeModuleGrant"> | Pick<Prisma.TransactionClient, "employeeModuleGrant">

/** Coches d'une fiche, bornées au catalogue et à ce que son rôle peut détenir. */
export async function readEmployeeModuleGrants(db: Reader, employeeId: string, companyId: string, role: string): Promise<string[]> {
  const allowed = new Set(grantableKeysForRole(role))
  if (allowed.size === 0) return []
  try {
    const rows = await db.employeeModuleGrant.findMany({ where: { employeeId, companyId }, select: { moduleKey: true } })
    return sanitizeModuleKeys(rows.map((r) => r.moduleKey)).filter((k) => allowed.has(k))
  } catch {
    return []
  }
}

/** Coches portées par la session : fiche ACTIVE de la société active, rôle EMPLOYEE ou TEAM_LEADER uniquement. */
export async function loadModuleGrants(
  db: Reader,
  profile: { id: string; active: boolean; role: string } | null | undefined,
  access: { companyId: string | null; role: string },
): Promise<string[]> {
  if (!profile?.active || !access.companyId || profile.role !== access.role || !GRANTABLE_ROLES.includes(access.role)) return []
  return readEmployeeModuleGrants(db, profile.id, access.companyId, access.role)
}

/** La fiche active (userId, société) détient-elle la coche ? Lecture directe en base, pour les gardes qui relisent l'autorité. */
export async function hasModuleGrant(db: Reader & Pick<PrismaClient, "employee">, userId: string, companyId: string, moduleKeys: readonly string[]): Promise<boolean> {
  try {
    const profile = await db.employee.findFirst({
      where: { userId, companyId, active: true, company: { active: true }, user: { active: true } },
      select: { id: true, role: true },
    })
    if (!profile) return false
    const grants = await readEmployeeModuleGrants(db, profile.id, companyId, profile.role)
    return moduleKeys.some((k) => grants.includes(k))
  } catch {
    return false
  }
}

/** Remplace les coches d'une fiche (transaction de l'appelant). Clés hors catalogue ou non attribuables au rôle : ignorées. */
export async function replaceEmployeeModuleGrants(
  tx: Prisma.TransactionClient,
  input: { employeeId: string; companyId: string; role: string; keys: unknown; grantedById: string },
): Promise<string[]> {
  const allowed = new Set(grantableKeysForRole(input.role))
  const keys = sanitizeModuleKeys(input.keys).filter((k) => allowed.has(k))
  await tx.employeeModuleGrant.deleteMany({ where: { employeeId: input.employeeId, companyId: input.companyId, moduleKey: { notIn: keys } } })
  if (keys.length > 0) {
    await tx.employeeModuleGrant.createMany({
      data: keys.map((moduleKey) => ({ employeeId: input.employeeId, companyId: input.companyId, moduleKey, grantedById: input.grantedById })),
      skipDuplicates: true,
    })
  }
  return keys
}
