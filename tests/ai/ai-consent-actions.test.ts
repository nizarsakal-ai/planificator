/**
 * Actions serveur de l'accord IA : droits, société prise dans la session, trace dans l'historique, retrait.
 * Doubles de @/auth, @/lib/prisma et next/cache ; aucune base réelle.
 * Lancer : node --import tsx --experimental-test-module-mocks --test tests/ai/ai-consent-actions.test.ts
 */
import assert from "node:assert/strict"
import { beforeEach, describe, it, mock } from "node:test"

let session: unknown = null
const calls: Array<{ op: string; args: unknown }> = []
const tx = {
  companySettings: { upsert: async (args: unknown) => { calls.push({ op: "companySettings.upsert", args }) } },
  historyLog: { create: async (args: unknown) => { calls.push({ op: "historyLog.create", args }) } },
  user: { update: async (args: unknown) => { calls.push({ op: "user.update", args }) } },
}
const db = { $transaction: async (fn: (t: typeof tx) => Promise<void>) => { calls.push({ op: "$transaction", args: null }); await fn(tx) } }
mock.module("@/auth", { namedExports: { auth: async () => session } })
mock.module("@/lib/prisma", { namedExports: { prisma: db } })
mock.module("next/cache", { namedExports: { revalidatePath: () => undefined } })

type Actions = typeof import("@/lib/actions/ai-consent.actions")
let actions: Actions
const as = (role: string | null, companyId: string | null = "coA") => { session = role === null ? null : { user: { id: "u1", role, companyId } } }
const find = (op: string) => calls.filter((c) => c.op === op)

beforeEach(async () => {
  calls.length = 0
  actions ??= await import("@/lib/actions/ai-consent.actions")
})

describe("accord collectif : droits", () => {
  it("non connecté : refusé, aucun accès base", async () => {
    as(null)
    assert.deepEqual(await actions.setCompanyAiConsentOnBehalf(true), { ok: false, error: "Connexion requise." })
    assert.deepEqual(calls, [])
  })
  it("rôle non administrateur : refusé, aucun accès base", async () => {
    for (const role of ["EMPLOYEE", "TEAM_LEADER", "CLIENT"]) {
      as(role)
      assert.deepEqual(await actions.setCompanyAiConsentOnBehalf(true), { ok: false, error: "Réservé aux administrateurs." }, role)
    }
    assert.deepEqual(calls, [])
  })
  it("SUPER_ADMIN sans société : refusé avec un message exact, aucun accès base", async () => {
    as("SUPER_ADMIN", null)
    assert.deepEqual(await actions.setCompanyAiConsentOnBehalf(true), { ok: false, error: "Aucune société associée à ce compte." })
    assert.deepEqual(calls, [])
  })
})

describe("accord collectif : écriture", () => {
  it("ADMIN : la société vient de la session, l'accord et l'historique sont écrits dans la même transaction", async () => {
    as("ADMIN", "coA")
    assert.deepEqual(await actions.setCompanyAiConsentOnBehalf(true), { ok: true })
    assert.equal(find("$transaction").length, 1)
    const up = find("companySettings.upsert")[0].args as { where: { companyId: string }; update: Record<string, unknown> }
    assert.equal(up.where.companyId, "coA")
    assert.equal(up.update.aiConsentOnBehalfBy, "u1")
    assert.ok(up.update.aiConsentOnBehalfAt instanceof Date)
    assert.equal(typeof up.update.aiConsentOnBehalfVersion, "string")
    const log = find("historyLog.create")[0].args as { data: { companyId: string; actorId: string; entityType: string; action: string } }
    assert.deepEqual({ c: log.data.companyId, a: log.data.actorId, e: log.data.entityType, x: log.data.action }, { c: "coA", a: "u1", e: "AI_COMPANY_CONSENT", x: "CREATED" })
  })
  it("retrait : les trois champs sont remis à null et le retrait est tracé", async () => {
    as("ADMIN", "coA")
    assert.deepEqual(await actions.setCompanyAiConsentOnBehalf(false), { ok: true })
    const up = find("companySettings.upsert")[0].args as { update: Record<string, unknown> }
    assert.deepEqual(up.update, { aiConsentOnBehalfAt: null, aiConsentOnBehalfBy: null, aiConsentOnBehalfVersion: null })
    assert.equal((find("historyLog.create")[0].args as { data: { action: string } }).data.action, "DELETED")
  })
})

describe("accord individuel : le retrait est explicite", () => {
  it("accepter efface le retrait ; retirer l'enregistre", async () => {
    as("EMPLOYEE", "coA")
    await actions.setOwnAiConsent(true)
    const on = find("user.update")[0].args as { data: Record<string, unknown> }
    assert.equal(on.data.aiOptOutAt, null)
    assert.ok(on.data.aiConsentAt instanceof Date)
    calls.length = 0
    await actions.setOwnAiConsent(false)
    const off = find("user.update")[0].args as { data: Record<string, unknown> }
    assert.equal(off.data.aiConsentAt, null)
    assert.ok(off.data.aiOptOutAt instanceof Date)
  })
})
