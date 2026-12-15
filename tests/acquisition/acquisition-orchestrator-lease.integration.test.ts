/**
 * PLAN-ACQ-V2-001 — Test intégration lease (PostgreSQL) si env présent.
 */
process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test"

import { describe, it, before, after } from "node:test"
import assert from "node:assert/strict"
import { PrismaClient } from "@prisma/client"
import { PrismaAcquisitionOrchestratorLeaseRepository } from "@/lib/acquisition/orchestrator/acquisition-orchestrator-lease.repository"
import { createOrchestratorLeaseTransactionalFence } from "@/lib/acquisition/orchestrator/orchestrator-lease-tx-fence"
import { ACQUISITION_ORCHESTRATOR_LEASE_KEY } from "@/lib/acquisition/orchestrator/acquisition-orchestrator-feature-flag"

const TEST_URL = process.env.TEST_ACQUISITION_DATABASE_URL
const enabled = Boolean(TEST_URL)

const db = enabled
  ? new PrismaClient({ datasources: { db: { url: TEST_URL! } } })
  : (null as unknown as PrismaClient)

const RUN = { skip: enabled ? undefined : "TEST_ACQUISITION_DATABASE_URL non défini" }

describe("acquisition-orchestrator-lease PG", RUN, () => {
  const key = `${ACQUISITION_ORCHESTRATOR_LEASE_KEY}-test-${Date.now()}`
  const repo = enabled
    ? new PrismaAcquisitionOrchestratorLeaseRepository(db)
    : (null as unknown as PrismaAcquisitionOrchestratorLeaseRepository)

  before(async () => {
    await db.$executeRaw`
      INSERT INTO "acquisition_orchestrator_leases" ("key", "ownerRunId", "leaseExpiresAt", "acquiredAt", "updatedAt")
      VALUES (${key}, NULL, NULL, NULL, (clock_timestamp() AT TIME ZONE 'UTC'))
      ON CONFLICT ("key") DO NOTHING
    `
  })

  after(async () => {
    await db.$executeRaw`DELETE FROM "acquisition_orchestrator_leases" WHERE "key" = ${key}`
    await db.$disconnect()
  })

  it("concurrence : un ACQUIRED, un ALREADY_RUNNING", async () => {
    const [a, b] = await Promise.all([
      repo.acquire({ key, ownerRunId: "pg-a", leaseTtlMs: 60_000 }),
      repo.acquire({ key, ownerRunId: "pg-b", leaseTtlMs: 60_000 }),
    ])
    const outcomes = [a.outcome, b.outcome].sort()
    assert.deepEqual(outcomes, ["ACQUIRED", "ALREADY_RUNNING"])
    const winner = a.outcome === "ACQUIRED" ? "pg-a" : "pg-b"
    const relWrong = await repo.release({ key, ownerRunId: "not-owner" })
    assert.equal(relWrong.outcome, "NOT_OWNER")
    const rel = await repo.release({ key, ownerRunId: winner })
    assert.equal(rel.outcome, "RELEASED")
  })

  it("un bail reste opposable entre sessions de fuseaux différents", async () => {
    const owner = { key, ownerRunId: "pg-utc" }
    const fence = createOrchestratorLeaseTransactionalFence({ leaseKey: key, ownerRunId: owner.ownerRunId })
    assert.equal((await repo.acquire({ ...owner, leaseTtlMs: 120_000 })).outcome, "ACQUIRED")
    try {
      // Un intervalle mesuré par la base elle-même ne dépend pas de l'horloge de Node.
      const checkRemaining = async () => {
        const [row] = await db.$queryRaw<Array<{ valid: boolean }>>`
          SELECT ("leaseExpiresAt" AT TIME ZONE 'UTC') - clock_timestamp()
            BETWEEN interval '1 minute' AND interval '121 seconds' AS valid
          FROM "acquisition_orchestrator_leases" WHERE "key" = ${key}
        `
        assert.equal(row?.valid, true)
      }
      await checkRemaining()
      const checkFence = async (expected: "OWNED" | "NOT_OWNED") => {
        for (const zone of ["Europe/Paris", "UTC", "America/New_York"]) {
          await db.$transaction(async (tx) => {
            await tx.$queryRaw`SELECT set_config('TimeZone', ${zone}, true)`
            assert.equal(await fence.assertOwnedAndLock(tx), expected)
          })
        }
      }
      await checkFence("OWNED")
      assert.equal((await repo.renew({ ...owner, leaseTtlMs: 120_000 })).outcome, "OWNED")
      await checkRemaining()
      await db.$executeRaw`
        UPDATE "acquisition_orchestrator_leases"
        SET "leaseExpiresAt" = (clock_timestamp() AT TIME ZONE 'UTC') + interval '2 minutes'
        WHERE "key" = ${key}
      `
      const rival = { key, ownerRunId: "pg-rival", leaseTtlMs: 120_000 }
      assert.equal((await repo.acquire(rival)).outcome, "ALREADY_RUNNING")
      assert.equal((await repo.assertOwned(owner)).outcome, "OWNED")
      await db.$executeRaw`
        UPDATE "acquisition_orchestrator_leases"
        SET "leaseExpiresAt" = (clock_timestamp() AT TIME ZONE 'UTC') - interval '1 second'
        WHERE "key" = ${key}
      `
      await checkFence("NOT_OWNED")
      assert.equal((await repo.renew({ ...owner, leaseTtlMs: 120_000 })).outcome, "NOT_OWNER")
      assert.equal((await repo.acquire(rival)).outcome, "ACQUIRED")
      assert.equal((await repo.release(owner)).outcome, "NOT_OWNER")
      assert.equal((await repo.release(rival)).outcome, "RELEASED")
    } finally {
      await repo.release(owner)
    }
  })
})
