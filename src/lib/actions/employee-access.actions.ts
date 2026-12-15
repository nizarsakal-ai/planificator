"use server"

/**
 * Accès délégués par module — écriture des coches d'une fiche employé.
 * SUPER_ADMIN uniquement (une session d'accès délégué n'est jamais présentée SUPER_ADMIN), société active de la session,
 * fiche de cette société. Les clés hors catalogue, indisponibles ou non attribuables au rôle de la fiche sont ignorées.
 */
import { revalidatePath } from "next/cache"
import { auth } from "@/auth"
import { prisma } from "@/lib/prisma"
import { MODULE_TICKET_CARBURANT, grantableKeysForRole, sanitizeModuleKeys } from "@/lib/access/module-catalog"
import { baseRoleOf } from "@/lib/access/module-session"
import { availableModuleKeys } from "@/lib/access/module-availability"
import { replaceEmployeeModuleGrants } from "@/lib/access/module-grants"

export async function updateEmployeeModuleAccess(employeeId: string, keys: string[]) {
  const session = await auth()
  const user = session?.user
  if (!user?.id) return { error: "Non authentifié." }
  if (user.role !== "SUPER_ADMIN") return { error: "Seul le Super Admin attribue les accès." }
  if (!user.companyId) return { error: "Aucune entreprise active." }
  if (typeof employeeId !== "string" || !employeeId || employeeId.length > 64) return { error: "Employé introuvable." }
  const companyId = user.companyId

  const available = new Set(availableModuleKeys(companyId))
  const wanted = sanitizeModuleKeys(keys).filter((key) => available.has(key))
  try {
    const saved = await prisma.$transaction(async (tx) => {
      const employee = await tx.employee.findFirst({ where: { id: employeeId, companyId }, select: { id: true, role: true } })
      if (!employee) return null
      const result = await replaceEmployeeModuleGrants(tx, { employeeId, companyId, role: employee.role, keys: wanted, grantedById: user.id! })
      await tx.historyLog.create({
        data: { companyId, actorId: user.id!, action: "UPDATED", entityType: "Employee", entityId: employeeId, detail: `Accès aux modules : ${result.length ? result.join(", ") : "aucun"}` },
      })
      return result
    })
    if (!saved) return { error: "Employé introuvable." }
    revalidatePath(`/employes/${employeeId}`)
    return { success: true as const, keys: saved }
  } catch (e) {
    console.error("[acces] UPDATE_MODULE_ACCESS_FAILED", { error: e instanceof Error ? e.name : "unknown" })
    return { error: "Les accès n'ont pas pu être enregistrés. Réessayez." }
  }
}

/**
 * Coche « Ticket carburant / péage » depuis la liste des employés : ADMIN ou SUPER_ADMIN réel (rôle de base, jamais une
 * session d'accès délégué), société active, fiche EMPLOYEE / TEAM_LEADER de cette société (un ADMIN l'a d'office).
 * N'ajoute ou ne retire QUE cette coche ; les autres accès de la fiche ne changent pas.
 */
export async function setEmployeeFuelTicketAccess(employeeId: string, enabled: boolean) {
  const session = await auth()
  const user = session?.user
  if (!user?.id) return { error: "Non authentifié." }
  const baseRole = baseRoleOf(user)
  if (baseRole !== "ADMIN" && baseRole !== "SUPER_ADMIN") return { error: "Seul un administrateur ouvre le ticket carburant." }
  if (!user.companyId) return { error: "Aucune entreprise active." }
  if (typeof employeeId !== "string" || !employeeId || employeeId.length > 64 || typeof enabled !== "boolean") return { error: "Employé introuvable." }
  const companyId = user.companyId
  if (!availableModuleKeys(companyId).includes(MODULE_TICKET_CARBURANT)) return { error: "Le ticket carburant n'est pas activé." }

  try {
    const saved = await prisma.$transaction(async (tx) => {
      const employee = await tx.employee.findFirst({ where: { id: employeeId, companyId }, select: { id: true, role: true } })
      if (!employee) return "NOT_FOUND" as const
      if (!grantableKeysForRole(employee.role).includes(MODULE_TICKET_CARBURANT)) return "IMPLICIT" as const
      if (enabled) {
        await tx.employeeModuleGrant.createMany({
          data: [{ employeeId, companyId, moduleKey: MODULE_TICKET_CARBURANT, grantedById: user.id! }],
          skipDuplicates: true,
        })
      } else {
        await tx.employeeModuleGrant.deleteMany({ where: { employeeId, companyId, moduleKey: MODULE_TICKET_CARBURANT } })
      }
      await tx.historyLog.create({
        data: { companyId, actorId: user.id!, action: "UPDATED", entityType: "Employee", entityId: employeeId, detail: `Ticket carburant / péage : ${enabled ? "ouvert" : "retiré"}` },
      })
      return "OK" as const
    })
    if (saved === "NOT_FOUND") return { error: "Employé introuvable." }
    if (saved === "IMPLICIT") return { error: "Un administrateur a déjà accès au ticket carburant." }
    revalidatePath("/employes")
    revalidatePath(`/employes/${employeeId}`)
    return { success: true as const, enabled }
  } catch (e) {
    console.error("[acces] UPDATE_FUEL_TICKET_ACCESS_FAILED", { error: e instanceof Error ? e.name : "unknown" })
    return { error: "L'accès n'a pas pu être enregistré. Réessayez." }
  }
}

/** Même coche pour toutes les fiches ACTIVES EMPLOYEE / TEAM_LEADER de la société (mêmes règles que la coche unitaire). */
export async function setAllEmployeesFuelTicketAccess(enabled: boolean) {
  const session = await auth()
  const user = session?.user
  if (!user?.id) return { error: "Non authentifié." }
  const baseRole = baseRoleOf(user)
  if (baseRole !== "ADMIN" && baseRole !== "SUPER_ADMIN") return { error: "Seul un administrateur ouvre le ticket carburant." }
  if (!user.companyId) return { error: "Aucune entreprise active." }
  if (typeof enabled !== "boolean") return { error: "Demande invalide." }
  const companyId = user.companyId
  if (!availableModuleKeys(companyId).includes(MODULE_TICKET_CARBURANT)) return { error: "Le ticket carburant n'est pas activé." }

  try {
    const count = await prisma.$transaction(async (tx) => {
      const employees = await tx.employee.findMany({
        where: { companyId, active: true, role: { in: ["EMPLOYEE", "TEAM_LEADER"] } },
        select: { id: true },
      })
      const ids = employees.map((e) => e.id)
      if (enabled) {
        await tx.employeeModuleGrant.createMany({
          data: ids.map((employeeId) => ({ employeeId, companyId, moduleKey: MODULE_TICKET_CARBURANT, grantedById: user.id! })),
          skipDuplicates: true,
        })
      } else {
        await tx.employeeModuleGrant.deleteMany({ where: { companyId, moduleKey: MODULE_TICKET_CARBURANT, employeeId: { in: ids } } })
      }
      await tx.historyLog.create({
        data: { companyId, actorId: user.id!, action: "UPDATED", entityType: "Employee", entityId: companyId, detail: `Ticket carburant / péage : ${enabled ? "ouvert" : "retiré"} pour ${ids.length} employé(s) actif(s)` },
      })
      return ids.length
    })
    revalidatePath("/employes")
    return { success: true as const, enabled, count }
  } catch (e) {
    console.error("[acces] UPDATE_FUEL_TICKET_ACCESS_ALL_FAILED", { error: e instanceof Error ? e.name : "unknown" })
    return { error: "Les accès n'ont pas pu être enregistrés. Réessayez." }
  }
}
