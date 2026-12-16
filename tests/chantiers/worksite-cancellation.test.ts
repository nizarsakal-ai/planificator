import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import { canCancelWorksite, cancelWorksiteCore, readCancellation, restoreWorksiteCore } from "@/lib/chantiers/worksite-cancellation.core"

const actor = { companyId: "c1", actorUserId: "admin" }
const d = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`)

function fake(opts: { status?: string; clockedToday?: number; updateCount?: number; found?: boolean } = {}) {
  const calls: Record<string, unknown[]> = {}
  const log = (k: string, v: unknown) => { (calls[k] ??= []).push(v) }
  const rows = [
    { id: "a-past", teamId: "t1", date: d("2026-12-15") },
    { id: "a-today", teamId: "t1", date: d("2026-12-16") },
    { id: "a-next", teamId: "t2", date: d("2026-12-17") },
  ]
  const tx = {
    worksite: {
      findFirst: async (a: unknown) => { log("find", a); return opts.found === false ? null : { id: "w1", name: "Rouen", status: opts.status ?? "IN_PROGRESS" } },
      updateMany: async (a: unknown) => { log("update", a); return { count: opts.updateCount ?? 1 } },
    },
    timeclock: { count: async () => opts.clockedToday ?? 0 },
    assignment: {
      findMany: async (a: { where: { date: { gte: Date }; signature: null } }) => { log("assignFind", a); return rows.filter((r) => r.date >= a.where.date.gte) },
      deleteMany: async (a: { where: { id: { in: string[] } } }) => { log("deleted", a.where.id.in); return { count: a.where.id.in.length } },
    },
    team: { findMany: async (a: unknown) => { log("teams", a); return [{ leader: { userId: "chef" } }, { leader: { userId: null } }, { leader: { userId: "chef" } }] } },
    notification: { createMany: async (a: { data: unknown[] }) => { log("notif", a.data); return { count: a.data.length } } },
    historyLog: { create: async (a: { data: unknown }) => { log("history", a.data); return {} } },
  }
  return { tx: tx as unknown as Parameters<typeof cancelWorksiteCore>[0], calls }
}
const input = { worksiteId: "w1", reason: " Annulé par le client ", todayYmd: "2026-12-16" }

describe("annulation d'un chantier", () => {
  it("retire les jours à venir, garde le passé, prévient chaque chef une fois et journalise", async () => {
    const { tx, calls } = fake()
    const r = await cancelWorksiteCore(tx, input, actor)
    assert.deepEqual(r, { ok: true, data: { removedDays: 2 } })
    assert.deepEqual(calls.deleted, [["a-today", "a-next"]])
    assert.equal((calls.notif[0] as unknown[]).length, 1)
    const h = calls.history[0] as { newValue: unknown; companyId: string }
    assert.deepEqual(h.newValue, { status: "CANCELLED", reason: "Annulé par le client" })
    assert.equal(h.companyId, "c1")
  })

  it("garde la journée en cours si quelqu'un a pointé, et ne vise que les affectations non signées", async () => {
    const { tx, calls } = fake({ clockedToday: 1 })
    await cancelWorksiteCore(tx, input, actor)
    assert.deepEqual(calls.deleted, [["a-next"]])
    assert.equal((calls.assignFind[0] as { where: { signature: unknown } }).where.signature, null)
  })

  it("refuse sans motif, hors société, déjà annulé, terminé ou modifié entre-temps : aucune affectation retirée", async () => {
    const cases = [
      [fake(), { ...input, reason: "  " }], [fake(), { ...input, reason: "x".repeat(501) }], [fake({ found: false }), input],
      [fake({ status: "CANCELLED" }), input], [fake({ status: "COMPLETED" }), input], [fake({ status: "ARCHIVED" }), input], [fake({ updateCount: 0 }), input],
    ] as const
    for (const [f, i] of cases) {
      const r = await cancelWorksiteCore(f.tx, i, actor)
      assert.equal(r.ok, false)
      assert.equal(f.calls.deleted, undefined)
      assert.equal(f.calls.history, undefined)
    }
  })

  it("recherche et écrit toujours dans la société de la session", async () => {
    const { tx, calls } = fake()
    await cancelWorksiteCore(tx, input, actor)
    assert.equal((calls.find[0] as { where: { companyId: string } }).where.companyId, "c1")
    assert.equal((calls.update[0] as { where: { companyId: string } }).where.companyId, "c1")
  })

  it("remise en route : seulement depuis « annulé », vers « planifié »", async () => {
    const f = fake()
    assert.equal((await restoreWorksiteCore(f.tx, { worksiteId: "w1" }, actor)).ok, true)
    assert.deepEqual(f.calls.update[0], { where: { id: "w1", companyId: "c1", status: "CANCELLED" }, data: { status: "PLANNED" } })
    assert.equal((await restoreWorksiteCore(fake({ updateCount: 0 }).tx, { worksiteId: "w1" }, actor)).ok, false)
  })

  it("statuts annulables et lecture du motif", () => {
    assert.deepEqual(["PLANNED", "IN_PROGRESS", "EXTENDED", "DELAYED", "COMPLETED", "ARCHIVED", "CANCELLED"].filter(canCancelWorksite), ["PLANNED", "IN_PROGRESS", "EXTENDED", "DELAYED"])
    assert.equal(readCancellation(null), null)
    assert.equal(readCancellation({ createdAt: d("2026-12-16"), newValue: { reason: "Pluie" } })?.reason, "Pluie")
  })

  it("n'écrit ni devis ni facture", () => {
    assert.doesNotMatch(readFileSync("src/lib/chantiers/worksite-cancellation.core.ts", "utf8"), /tx\.(quote|invoice)/)
  })
})

describe("factures : seulement à la demande du gestionnaire", () => {
  it("la création d'une facture client n'est atteignable ni par le Copilote, ni par les automatisations, ni par une tâche planifiée", () => {
    const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "src/lib/copilot", "src/lib/automation", "src/app/api/cron", "src/app/api/assistant"], { encoding: "utf8" }).split("\n").filter((f) => /\.tsx?$/.test(f))
    assert.ok(files.length > 10)
    for (const f of files) assert.doesNotMatch(readFileSync(f, "utf8"), /convertQuote|createDraftInvoice|createDepositInvoice|issueInvoice|invoice\.(create|upsert)\b/, f)
  })
})
