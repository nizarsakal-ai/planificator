/**
 * Module Tâches — cœur testable du suivi (changement de statut, suppression), hors fichier "use server".
 *
 * Mêmes invariants que la création : identité relue côté serveur, réservé aux administrateurs actifs d'une
 * entreprise active, et chaque écriture est filtrée par (id, companyId) : une tâche d'une autre entreprise est
 * introuvable, jamais modifiée.
 */
import { authorizeTaskCreation, FORBIDDEN_MESSAGE, type TaskActor } from "@/lib/actions/task-create.core"
import { REFERENCE_ID_MAX, TASK_STATUSES, type TaskStatus } from "@/lib/tasks/task.schema"

export const TASK_NOT_FOUND_MESSAGE = "Tâche introuvable."

export type ManageTaskDeps = {
  auth: () => Promise<{ user?: { id?: string | null } | null } | null>
  loadAccount: (userId: string) => Promise<TaskActor | null>
  /** Nombre de lignes modifiées (0 = tâche absente de l'entreprise). */
  updateStatus: (args: { id: string; companyId: string; status: TaskStatus }) => Promise<number>
  /** Nombre de lignes supprimées (0 = tâche absente de l'entreprise). */
  remove: (args: { id: string; companyId: string }) => Promise<number>
  revalidate: () => void
}

export type ManageTaskResult = { ok: true } | { ok: false; message: string }

const validId = (id: unknown): id is string => typeof id === "string" && id.length > 0 && id.length <= REFERENCE_ID_MAX

async function companyOf(deps: ManageTaskDeps): Promise<string | null> {
  const userId = (await deps.auth())?.user?.id
  if (!userId) return null
  const authz = authorizeTaskCreation(await deps.loadAccount(userId))
  return authz.ok ? authz.companyId : null
}

export async function setTaskStatusCore(id: unknown, status: unknown, deps: ManageTaskDeps): Promise<ManageTaskResult> {
  const companyId = await companyOf(deps)
  if (!companyId) return { ok: false, message: FORBIDDEN_MESSAGE }
  if (!validId(id)) return { ok: false, message: TASK_NOT_FOUND_MESSAGE }
  if (typeof status !== "string" || !(TASK_STATUSES as readonly string[]).includes(status)) return { ok: false, message: "Statut invalide." }
  const count = await deps.updateStatus({ id, companyId, status: status as TaskStatus })
  if (count === 0) return { ok: false, message: TASK_NOT_FOUND_MESSAGE }
  deps.revalidate()
  return { ok: true }
}

export async function deleteTaskCore(id: unknown, deps: ManageTaskDeps): Promise<ManageTaskResult> {
  const companyId = await companyOf(deps)
  if (!companyId) return { ok: false, message: FORBIDDEN_MESSAGE }
  if (!validId(id)) return { ok: false, message: TASK_NOT_FOUND_MESSAGE }
  const count = await deps.remove({ id, companyId })
  if (count === 0) return { ok: false, message: TASK_NOT_FOUND_MESSAGE }
  deps.revalidate()
  return { ok: true }
}

/** Échéance dépassée : tâche non terminée dont la date (minuit UTC) est antérieure au jour courant (UTC). */
export function isTaskOverdue(task: { status: TaskStatus; dueDate: Date | null }, now: Date): boolean {
  if (!task.dueDate || task.status === "DONE") return false
  return task.dueDate.getTime() < Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
}
