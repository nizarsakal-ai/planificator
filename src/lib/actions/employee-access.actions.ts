"use server"

/**
 * Accès délégués par module — écriture des coches d'une fiche employé.
 * SUPER_ADMIN uniquement (une session d'accès délégué n'est jamais présentée SUPER_ADMIN), société active de la session,
 * fiche de cette société. Les clés hors catalogue, indisponibles ou non attribuables au rôle de la fiche sont ignorées.
 */
import { revalidatePath } from "next/cache"
import { auth } from "@/auth"
import { prisma } from "@/lib/prisma"
import { sanitizeModuleKeys } from "@/lib/access/module-catalog"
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
