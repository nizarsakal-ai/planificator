/** Module Tâches — suivi (statut, suppression) : autorisation, cloisonnement par entreprise, validation. */
import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { deleteTaskCore, isTaskOverdue, setTaskStatusCore, TASK_NOT_FOUND_MESSAGE, type ManageTaskDeps } from "@/lib/tasks/task-manage.core"
import { FORBIDDEN_MESSAGE, type TaskActor } from "@/lib/actions/task-create.core"

const admin: TaskActor = { id: "u1", active: true, role: "ADMIN", companyId: "c1", company: { active: true } }

function deps(over: Partial<ManageTaskDeps> & { account?: TaskActor | null; rows?: number } = {}) {
  const calls: { update: unknown[]; remove: unknown[]; revalidated: number } = { update: [], remove: [], revalidated: 0 }
  const d: ManageTaskDeps = {
    auth: async () => ({ user: { id: "u1" } }),
    loadAccount: async () => (over.account === undefined ? admin : over.account),
    updateStatus: async (a) => { calls.update.push(a); return over.rows ?? 1 },
    remove: async (a) => { calls.remove.push(a); return over.rows ?? 1 },
    revalidate: () => { calls.revalidated++ },
    ...over,
  }
  return { d, calls }
}

describe("setTaskStatusCore", () => {
  it("administrateur : écriture filtrée par (id, entreprise du compte), puis revalidation", async () => {
    const { d, calls } = deps()
    assert.deepEqual(await setTaskStatusCore("t1", "DONE", d), { ok: true })
    assert.deepEqual(calls.update, [{ id: "t1", companyId: "c1", status: "DONE" }])
    assert.equal(calls.revalidated, 1)
  })
  it("sans session, compte inactif, employé, entreprise inactive ou absente : refus sans écriture", async () => {
    const refused: Partial<ManageTaskDeps & { account: TaskActor | null }>[] = [
      { auth: async () => null },
      { account: null },
      { account: { ...admin, active: false } },
      { account: { ...admin, role: "EMPLOYEE" } },
      { account: { ...admin, role: "TEAM_LEADER" } },
      { account: { ...admin, company: { active: false } } },
      { account: { ...admin, companyId: null, company: null } },
    ]
    for (const over of refused) {
      const { d, calls } = deps(over)
      assert.deepEqual(await setTaskStatusCore("t1", "DONE", d), { ok: false, message: FORBIDDEN_MESSAGE })
      assert.deepEqual(await deleteTaskCore("t1", d), { ok: false, message: FORBIDDEN_MESSAGE })
      assert.equal(calls.update.length + calls.remove.length + calls.revalidated, 0)
    }
  })
  it("statut inconnu ou identifiant aberrant : refus sans écriture", async () => {
    const { d, calls } = deps()
    for (const s of ["", "done", "ARCHIVED", null, 3, ["DONE"]]) assert.equal((await setTaskStatusCore("t1", s, d)).ok, false)
    for (const id of ["", null, 12, "x".repeat(192), ["t1"]]) assert.deepEqual(await setTaskStatusCore(id, "DONE", d), { ok: false, message: TASK_NOT_FOUND_MESSAGE })
    assert.equal(calls.update.length + calls.revalidated, 0)
  })
  it("tâche d'une autre entreprise (aucune ligne touchée) : introuvable, pas de revalidation", async () => {
    const { d, calls } = deps({ rows: 0 })
    assert.deepEqual(await setTaskStatusCore("t-autre", "DONE", d), { ok: false, message: TASK_NOT_FOUND_MESSAGE })
    assert.deepEqual(await deleteTaskCore("t-autre", d), { ok: false, message: TASK_NOT_FOUND_MESSAGE })
    assert.equal(calls.revalidated, 0)
  })
})

describe("deleteTaskCore", () => {
  it("suppression filtrée par (id, entreprise du compte)", async () => {
    const { d, calls } = deps()
    assert.deepEqual(await deleteTaskCore("t1", d), { ok: true })
    assert.deepEqual(calls.remove, [{ id: "t1", companyId: "c1" }])
    assert.equal(calls.revalidated, 1)
  })
})

describe("isTaskOverdue", () => {
  const now = new Date("2026-12-13T15:00:00Z")
  const day = (s: string) => new Date(`${s}T00:00:00Z`)
  it("en retard seulement si non terminée et échéance avant aujourd'hui", () => {
    assert.equal(isTaskOverdue({ status: "TODO", dueDate: day("2026-12-12") }, now), true)
    assert.equal(isTaskOverdue({ status: "IN_PROGRESS", dueDate: day("2026-12-13") }, now), false)
    assert.equal(isTaskOverdue({ status: "TODO", dueDate: day("2026-12-14") }, now), false)
    assert.equal(isTaskOverdue({ status: "DONE", dueDate: day("2026-12-01") }, now), false)
    assert.equal(isTaskOverdue({ status: "TODO", dueDate: null }, now), false)
  })
})
