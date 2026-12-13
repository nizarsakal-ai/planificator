"use server"

/**
 * Module Tâches V1 — Server Actions.
 * Adaptateur mince : branche Prisma / auth / revalidation réels sur le cœur testable.
 */

import { revalidatePath } from "next/cache"
import { prisma } from "@/lib/prisma"
import { auth } from "@/auth"
import { createTaskCore } from "@/lib/actions/task-create.core"
import { buildPrismaTaskDeps, type TaskPrismaClient } from "@/lib/actions/task-create.prisma"
import { taskFormDataToRaw } from "@/lib/tasks/task.schema"
import { deleteTaskCore, setTaskStatusCore, type ManageTaskDeps } from "@/lib/tasks/task-manage.core"

export async function createTask(
  formData: FormData
): Promise<{ success: true } | { error: string }> {
  const raw = taskFormDataToRaw(formData)
  const deps = buildPrismaTaskDeps(
    prisma as unknown as TaskPrismaClient,
    auth,
    () => { revalidatePath("/dashboard"); revalidatePath("/taches") }
  )
  const result = await createTaskCore(raw, deps)
  if (!result.ok) return { error: result.message }
  return { success: true }
}

// 13/12/2026 — écran Tâches : suivi (statut, suppression). Écritures filtrées par (id, companyId).
function manageDeps(): ManageTaskDeps {
  return {
    auth,
    loadAccount: (id) => prisma.user.findUnique({ where: { id }, select: { id: true, active: true, role: true, companyId: true, company: { select: { active: true } } } }),
    updateStatus: async ({ id, companyId, status }) => (await prisma.task.updateMany({ where: { id, companyId }, data: { status } })).count,
    remove: async ({ id, companyId }) => (await prisma.task.deleteMany({ where: { id, companyId } })).count,
    revalidate: () => { revalidatePath("/dashboard"); revalidatePath("/taches") },
  }
}

export async function setTaskStatus(id: string, status: string): Promise<{ success: true } | { error: string }> {
  const r = await setTaskStatusCore(id, status, manageDeps())
  return r.ok ? { success: true } : { error: r.message }
}

export async function deleteTask(id: string): Promise<{ success: true } | { error: string }> {
  const r = await deleteTaskCore(id, manageDeps())
  return r.ok ? { success: true } : { error: r.message }
}
