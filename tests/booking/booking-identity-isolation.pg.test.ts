/**
 * PLAN-BOOKING-FINAL-2 R4 — Tests PostgreSQL réels (base jetable).
 */
process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test"

import { describe, it, before, after } from "node:test"
import assert from "node:assert/strict"
import { cases, type Scenario } from "./helpers/booking-identity-cases"
import { dockerScenario } from "./helpers/booking-identity-docker"
import { PrismaClient } from "@prisma/client"
import { PENDING_SOURCE_KIND } from "@/lib/booking/booking-pending-identity"
import { runConfirmCreateTransaction } from "@/lib/booking/booking-confirm-idempotency"
import {
  handleBookingAgentPost,
  type BookingAgentDb,
} from "@/lib/booking/booking-agent.handler"
import {
  autoProcessPendingAccommodationsCore,
  type AutoProcessDb,
} from "@/lib/booking/booking-autoprocess.core"

import { bookingTestUrl } from "./helpers/booking-identity-url"

const TEST_URL = bookingTestUrl(process.env)
const enabled = Boolean(TEST_URL)
const RUN = { skip: enabled ? undefined : "Mode Docker ou base jetable non définie" }

const db = enabled
  ? new PrismaClient({ datasources: { db: { url: TEST_URL! } } })
  : (null as unknown as PrismaClient)

describe("BKG-FINAL-2 R3 — contraintes PG + métier", RUN, () => {
  let companyA = ""
  let companyB = ""
  let teamA = ""
  let teamB = ""
  let adminA = ""
  let adminB = ""
  const suffix = `id_${Date.now()}`

  before(async () => {
    const coA = await db.company.create({
      data: { name: `ID A ${suffix}`, slug: `ida-${suffix}` },
    })
    const coB = await db.company.create({
      data: { name: `ID B ${suffix}`, slug: `idb-${suffix}` },
    })
    companyA = coA.id
    companyB = coB.id
    const ua = await db.user.create({
      data: {
        email: `ida-${suffix}@t.local`,
        name: "A",
        password: "h",
        role: "ADMIN",
        companyId: companyA,
      },
    })
    const ub = await db.user.create({
      data: {
        email: `idb-${suffix}@t.local`,
        name: "B",
        password: "h",
        role: "ADMIN",
        companyId: companyB,
      },
    })
    adminA = ua.id
    adminB = ub.id
    const empA = await db.employee.create({
      data: {
        userId: ua.id,
        companyId: companyA,
        firstName: "A",
        lastName: "Lead",
      },
    })
    const empB = await db.employee.create({
      data: {
        userId: ub.id,
        companyId: companyB,
        firstName: "B",
        lastName: "Lead",
      },
    })
    teamA = (
      await db.team.create({
        data: {
          companyId: companyA,
          name: "TA",
          active: true,
          leaderId: empA.id,
        },
      })
    ).id
    teamB = (
      await db.team.create({
        data: {
          companyId: companyB,
          name: "TB",
          active: true,
          leaderId: empB.id,
        },
      })
    ).id
  })

  after(async () => {
    await db.pendingAccommodation.deleteMany({
      where: { companyId: { in: [companyA, companyB] } },
    })
    await db.accommodation.deleteMany({
      where: { companyId: { in: [companyA, companyB] } },
    })
    await db.processedGmailMessage.deleteMany({
      where: { companyId: { in: [companyA, companyB] } },
    })
    await db.team.deleteMany({ where: { companyId: { in: [companyA, companyB] } } })
    await db.employee.deleteMany({
      where: { companyId: { in: [companyA, companyB] } },
    })
    await db.user.deleteMany({ where: { companyId: { in: [companyA, companyB] } } })
    await db.company.deleteMany({ where: { id: { in: [companyA, companyB] } } })
    await db.$disconnect()
  })

  it("même bookingReference deux tenants → OK ; même tenant → rejeté", async () => {
    await db.accommodation.create({
      data: {
        companyId: companyA,
        teamId: teamA,
        createdById: adminA,
        address: "1",
        startDate: new Date("2026-09-01"),
        endDate: new Date("2026-09-02"),
        bookingReference: "SAME-REF",
        status: "UPCOMING",
        source: "n8n",
      },
    })
    await db.accommodation.create({
      data: {
        companyId: companyB,
        teamId: teamB,
        createdById: adminB,
        address: "2",
        startDate: new Date("2026-09-01"),
        endDate: new Date("2026-09-02"),
        bookingReference: "SAME-REF",
        status: "UPCOMING",
        source: "n8n",
      },
    })
    await assert.rejects(() =>
      db.accommodation.create({
        data: {
          companyId: companyA,
          teamId: teamA,
          createdById: adminA,
          address: "3",
          startDate: new Date("2026-09-01"),
          endDate: new Date("2026-09-02"),
          bookingReference: "SAME-REF",
          status: "UPCOMING",
          source: "n8n",
        },
      }),
      { code: "P2002" }
    )
    for (const companyId of [companyA, companyB]) {
      assert.equal(await db.accommodation.count({ where: { companyId, bookingReference: "SAME-REF" } }), 1)
    }
  })

  it("confirmation N8N → update/cancel par bookingReference", async () => {
    const ref = `N8N-${suffix}`
    const pending = await db.pendingAccommodation.create({
      data: {
        companyId: companyA,
        gmailMessageId: null,
        idempotencyKey: `n8n:${ref}`,
        sourceKind: "N8N",
        externalSourceId: ref,
        address: "10 rue Confirm",
        startDate: new Date("2026-10-01"),
        endDate: new Date("2026-10-03"),
        status: "PENDING",
      },
    })
    await runConfirmCreateTransaction(db, {
      companyId: companyA,
      userId: adminA,
      pendingId: pending.id,
      gmailMessageId: null,
      sourceKind: PENDING_SOURCE_KIND.N8N,
      externalSourceId: ref,
      idempotencyKey: `n8n:${ref}`,
      teamId: teamA,
      finalAddress: "10 rue Confirm",
      city: null,
      zipCode: null,
      doorCode: null,
      contactName: null,
      contactPhone: null,
      notes: null,
      startDate: new Date("2026-10-01"),
      endDate: new Date("2026-10-03"),
      notifyUserIds: [],
      teamName: "TA",
      startLabel: "a",
      endLabel: "b",
    })
    const found = await db.accommodation.findUnique({
      where: {
        companyId_bookingReference: {
          companyId: companyA,
          bookingReference: ref,
        },
      },
    })
    assert.ok(found)
    await db.accommodation.update({
      where: { id: found!.id },
      data: { status: "CANCELLED" },
    })
    assert.equal(
      (
        await db.accommodation.findUnique({
          where: {
            companyId_bookingReference: {
              companyId: companyA,
              bookingReference: ref,
            },
          },
        })
      )?.status,
      "CANCELLED"
    )
  })

  it("Agent hasAllData + bookingReference : retry handler → une seule Accommodation", async () => {
    const prevSecret = process.env.CRON_SECRET
    process.env.CRON_SECRET = "pg-agent-r4-secret"
    const ref = `AG-PG-${suffix}`
    const agentDb = db as unknown as BookingAgentDb
    const body = {
      companyId: companyA,
      rawEmailText: "email agent pg complet",
      bookingReference: ref,
    }
    const extract = async () => ({
      status: "confirmed",
      propertyName: "Hotel PG",
      address: "99 rue Agent PG",
      city: "Lyon",
      zipCode: "69001",
      startDate: "2026-11-01",
      endDate: "2026-11-03",
      teamName: "TA",
      doorCode: null,
      contactName: null,
      contactPhone: null,
      bookingReference: null,
    })
    try {
      const req = () =>
        new Request("http://localhost/api/booking/agent", {
          method: "POST",
          headers: {
            authorization: "Bearer pg-agent-r4-secret",
            "content-type": "application/json",
          },
          body: JSON.stringify(body),
        })
      const r1 = await handleBookingAgentPost(req(), {
        db: agentDb,
        extractFromEmail: extract,
        anthropicApiKey: null,
      })
      assert.equal(r1.status, 200)
      const j1 = (await r1.json()) as { action: string; id: string }
      assert.equal(j1.action, "created")

      const r2 = await handleBookingAgentPost(req(), {
        db: agentDb,
        extractFromEmail: extract,
        anthropicApiKey: null,
      })
      assert.equal(r2.status, 200)
      const j2 = (await r2.json()) as { action: string; id: string }
      assert.equal(j2.action, "created")
      assert.equal(j2.id, j1.id)

      const rows = await db.accommodation.findMany({
        where: { companyId: companyA, bookingReference: ref },
      })
      assert.equal(rows.length, 1)
      assert.equal(rows[0]!.source, "agent")
      assert.equal(rows[0]!.gmailSourceMessageId, null)

      const pendingCount = await db.pendingAccommodation.count({
        where: { companyId: companyA, idempotencyKey: `agent:${ref}` },
      })
      assert.equal(pendingCount, 0)

      // Même ref, autre tenant → Acc distincte autorisée
      const rB = await handleBookingAgentPost(
        new Request("http://localhost/api/booking/agent", {
          method: "POST",
          headers: {
            authorization: "Bearer pg-agent-r4-secret",
            "content-type": "application/json",
          },
          body: JSON.stringify({ ...body, companyId: companyB }),
        }),
        {
          db: agentDb,
          extractFromEmail: async () => ({
            ...(await extract()),
            teamName: "TB",
          }),
          anthropicApiKey: null,
        }
      )
      assert.equal(rB.status, 200)
      const both = await db.accommodation.findMany({
        where: { bookingReference: ref },
      })
      assert.equal(both.length, 2)
      assert.ok(both.some((a) => a.companyId === companyA))
      assert.ok(both.some((a) => a.companyId === companyB))
    } finally {
      if (prevSecret === undefined) delete process.env.CRON_SECRET
      else process.env.CRON_SECRET = prevSecret
    }
  })

  it("Agent stable externalEventId sans bookingReference → Pending idempotent (pas Acc)", async () => {
    const prevSecret = process.env.CRON_SECRET
    process.env.CRON_SECRET = "pg-agent-r4-secret"
    const eventId = `evt-pg-${suffix}`
    const agentDb = db as unknown as BookingAgentDb
    const body = {
      companyId: companyA,
      rawEmailText: "email agent event only",
      externalEventId: eventId,
    }
    const extract = async () => ({
      status: "confirmed",
      propertyName: "Hotel Event",
      address: "1 rue Event Only",
      city: null,
      zipCode: null,
      startDate: "2026-12-01",
      endDate: "2026-12-03",
      teamName: "TA",
      doorCode: null,
      contactName: null,
      contactPhone: null,
      bookingReference: null,
    })
    try {
      const req = () =>
        new Request("http://localhost/api/booking/agent", {
          method: "POST",
          headers: {
            authorization: "Bearer pg-agent-r4-secret",
            "content-type": "application/json",
          },
          body: JSON.stringify(body),
        })
      const r1 = await handleBookingAgentPost(req(), {
        db: agentDb,
        extractFromEmail: extract,
        anthropicApiKey: null,
      })
      assert.equal(r1.status, 200)
      const j1 = (await r1.json()) as { action: string; id: string }
      assert.equal(j1.action, "pending")

      const r2 = await handleBookingAgentPost(req(), {
        db: agentDb,
        extractFromEmail: extract,
        anthropicApiKey: null,
      })
      assert.equal(r2.status, 200)
      const j2 = (await r2.json()) as { action: string; id: string }
      assert.equal(j2.id, j1.id)

      const pendings = await db.pendingAccommodation.findMany({
        where: {
          companyId: companyA,
          idempotencyKey: `agent:${eventId}`,
        },
      })
      assert.equal(pendings.length, 1)
      assert.equal(pendings[0]!.sourceKind, "AGENT")
      assert.equal(pendings[0]!.externalSourceId, null)
      assert.equal(pendings[0]!.gmailMessageId, null)

      const accLeak = await db.accommodation.count({
        where: {
          companyId: companyA,
          OR: [
            { bookingReference: eventId },
            { address: "1 rue Event Only" },
          ],
        },
      })
      assert.equal(accLeak, 0)
    } finally {
      if (prevSecret === undefined) delete process.env.CRON_SECRET
      else process.env.CRON_SECRET = prevSecret
    }
  })

  it("autoProcess core PG : N8N/AGENT skip ; GMAIL crée Accommodation", async () => {
    // Isoler le jeu de pending pour des compteurs déterministes
    await db.pendingAccommodation.deleteMany({
      where: { companyId: companyA },
    })
    const richSnippet = `${"Booking confirmation body ".repeat(20)} team TA`
    const pN8n = await db.pendingAccommodation.create({
      data: {
        companyId: companyA,
        gmailMessageId: null,
        idempotencyKey: `n8n:AP-N8N-${suffix}`,
        sourceKind: "N8N",
        externalSourceId: `AP-N8N-${suffix}`,
        address: "10 rue Auto N8N",
        startDate: new Date("2026-10-10"),
        endDate: new Date("2026-10-12"),
        status: "PENDING",
        rawEmailSnippet: `[n8n] AP-N8N-${suffix}`,
      },
    })
    const pAgent = await db.pendingAccommodation.create({
      data: {
        companyId: companyA,
        gmailMessageId: null,
        idempotencyKey: `agent:ap-evt-${suffix}`,
        sourceKind: "AGENT",
        externalSourceId: null,
        address: "11 rue Auto Agent",
        startDate: new Date("2026-10-10"),
        endDate: new Date("2026-10-12"),
        status: "PENDING",
        rawEmailSnippet: "agent body",
      },
    })
    const gmailMsgId = `gmail-ap-${suffix}`
    const pGmail = await db.pendingAccommodation.create({
      data: {
        companyId: companyA,
        gmailMessageId: gmailMsgId,
        idempotencyKey: `gmail:${gmailMsgId}`,
        sourceKind: "GMAIL",
        externalSourceId: null,
        address: "12 rue Auto Gmail",
        startDate: new Date("2026-10-20"),
        endDate: new Date("2026-10-22"),
        status: "PENDING",
        rawEmailSnippet: richSnippet,
      },
    })

    const beforeAcc = await db.accommodation.count({
      where: { companyId: companyA },
    })

    const res = await autoProcessPendingAccommodationsCore({
      companyId: companyA,
      userId: adminA,
      db: db as unknown as AutoProcessDb,
      anthropicApiKey: "test-key-not-used",
      fetchGmailBody: async () => ({ ok: false }),
      createAiMessage: async () => ({
        type: "text",
        text: JSON.stringify({
          address: "12 rue Auto Gmail",
          city: "Lyon",
          zipCode: "69001",
          teamName: "TA",
          doorCode: null,
          contactPhone: null,
          contactName: null,
        }),
      }),
    })

    assert.ok("success" in res && res.success)
    assert.equal(res.skippedNonGmail, 2)
    assert.equal(res.processed, 1)
    assert.equal(res.failed, 0)

    const n8nAfter = await db.pendingAccommodation.findUnique({
      where: { id: pN8n.id },
    })
    const agentAfter = await db.pendingAccommodation.findUnique({
      where: { id: pAgent.id },
    })
    const gmailAfter = await db.pendingAccommodation.findUnique({
      where: { id: pGmail.id },
    })
    assert.equal(n8nAfter!.status, "PENDING")
    assert.equal(agentAfter!.status, "PENDING")
    assert.equal(gmailAfter!.status, "CONFIRMED")
    assert.ok(gmailAfter!.accommodationId)

    const afterAcc = await db.accommodation.count({
      where: { companyId: companyA },
    })
    assert.equal(afterAcc, beforeAcc + 1)

    const created = await db.accommodation.findUnique({
      where: { id: gmailAfter!.accommodationId! },
    })
    assert.equal(created!.source, "gmail-scan")
    assert.equal(created!.gmailSourceMessageId, gmailMsgId)
    assert.equal(created!.companyId, companyA)
  })
})

describe("BKG-FINAL-2 R3 — migration atomique A/B/C (docker self)", {
  skip:
    process.env.BOOKING_IDENTITY_MIGRATION_PG !== "1"
      ? "BOOKING_IDENTITY_MIGRATION_PG≠1"
      : undefined,
}, () => {
  for (const key of Object.keys(cases) as Scenario[]) {
    it(key + " — " + cases[key], () => dockerScenario(key))
  }
})
