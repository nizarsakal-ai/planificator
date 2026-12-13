"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Loader2, Trash2 } from "@/components/icons/icones"
import { deleteTask, setTaskStatus } from "@/lib/actions/task.actions"
import { TASK_STATUSES, TASK_STATUS_LABELS, type TaskStatus } from "@/lib/tasks/task.schema"

/** Changement de statut et suppression d'une tâche (liste /taches). */
export function TaskRowActions({ id, status, title }: { id: string; status: TaskStatus; title: string }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [confirm, setConfirm] = useState(false)

  const run = (fn: () => Promise<{ success: true } | { error: string }>, ok: string) => start(async () => {
    try {
      const r = await fn()
      if ("error" in r) toast.error(r.error)
      else { toast.success(ok); router.refresh() }
    } catch { toast.error("Erreur serveur : action non effectuée.") }
    setConfirm(false)
  })

  return (
    <div className="flex items-center justify-end gap-2">
      {pending && <Loader2 className="h-4 w-4 animate-spin text-slate-400" />}
      <select
        aria-label={`Statut de la tâche ${title}`}
        className="h-8 rounded-md border border-slate-200 bg-white px-2 text-sm"
        value={status}
        disabled={pending}
        onChange={(e) => run(() => setTaskStatus(id, e.target.value), "Statut mis à jour.")}
      >
        {TASK_STATUSES.map((s) => <option key={s} value={s}>{TASK_STATUS_LABELS[s]}</option>)}
      </select>
      <button
        type="button"
        disabled={pending}
        onClick={() => (confirm ? run(() => deleteTask(id), "Tâche supprimée.") : setConfirm(true))}
        onBlur={() => setTimeout(() => setConfirm(false), 200)}
        className={`flex items-center gap-1 rounded px-2 py-1 text-xs transition-colors ${confirm ? "bg-red-100 text-red-700 hover:bg-red-200" : "text-slate-400 hover:text-red-500"}`}
        title={confirm ? "Cliquer à nouveau pour confirmer" : "Supprimer"}
        aria-label={confirm ? `Confirmer la suppression de la tâche ${title}` : `Supprimer la tâche ${title}`}
      >
        <Trash2 className="h-3.5 w-3.5" />
        {confirm && "Confirmer ?"}
      </button>
    </div>
  )
}
