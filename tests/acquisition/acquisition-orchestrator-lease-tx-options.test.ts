/**
 * La prise du verrou orchestrateur doit attendre une connexion plus longtemps que le défaut
 * Prisma (2 s), sinon le cron échoue en P2028 au réveil de la base.
 */
process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test"

import assert from "node:assert/strict"
import { describe, it } from "node:test"
import {
  LEASE_ACQUIRE_TX_OPTIONS,
  PrismaAcquisitionOrchestratorLeaseRepository,
} from "@/lib/acquisition/orchestrator/acquisition-orchestrator-lease.repository"

function fakeDb(updatedRows: Array<{ key: string }>) {
  const calls: Array<{ maxWait?: number; timeout?: number } | undefined> = []
  const tx = {
    $executeRaw: async () => 1,
    $queryRaw: async () => updatedRows,
  }
  const db = {
    $transaction: async (fn: (t: typeof tx) => Promise<unknown>, options?: { maxWait?: number; timeout?: number }) => {
      calls.push(options)
      return fn(tx)
    },
    $executeRaw: async () => 0,
    $queryRaw: async () => [],
  }
  return { db, calls }
}

describe("acquisition-orchestrator-lease — délais de transaction", () => {
  it("passe maxWait et timeout explicites, plus longs que le défaut Prisma", async () => {
    const { db, calls } = fakeDb([{ key: "k" }])
    const repo = new PrismaAcquisitionOrchestratorLeaseRepository(db as never)
    const r = await repo.acquire({ key: "k", ownerRunId: "run-a", leaseTtlMs: 60_000 })
    assert.equal(r.outcome, "ACQUIRED")
    assert.equal(calls.length, 1)
    assert.deepEqual(calls[0], LEASE_ACQUIRE_TX_OPTIONS)
    assert.ok((calls[0]?.maxWait ?? 0) > 2_000)
    assert.ok((calls[0]?.timeout ?? 0) > (calls[0]?.maxWait ?? 0))
  })

  it("verrou déjà pris → ALREADY_RUNNING, avec les mêmes délais", async () => {
    const { db, calls } = fakeDb([])
    const repo = new PrismaAcquisitionOrchestratorLeaseRepository(db as never)
    const r = await repo.acquire({ key: "k", ownerRunId: "run-b", leaseTtlMs: 60_000 })
    assert.equal(r.outcome, "ALREADY_RUNNING")
    assert.deepEqual(calls[0], LEASE_ACQUIRE_TX_OPTIONS)
  })
})
