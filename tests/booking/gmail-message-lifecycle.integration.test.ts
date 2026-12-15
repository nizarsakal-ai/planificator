/**
 * Intégration PostgreSQL — C-BOOK-001.
 * Skip si TEST_ACQUISITION_DATABASE_URL absent.
 */
process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test"

import { describe, it, before, after } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { PrismaClient } from "@prisma/client"
import {
  BookingGmailMessageLifecycle,
  BOOKING_GMAIL_SUCCESS_STATUS_UPDATE_FAILED,
} from "@/lib/booking/gmail-message-lifecycle"
import { permanentBookingError } from "@/lib/booking/booking-gmail-errors"
import { createOrGetBookingScanResult } from "@/lib/booking/booking-scan-result"

import { bookingTestUrl } from "./helpers/booking-identity-url"

const TEST_URL = bookingTestUrl(process.env)
const enabled = Boolean(TEST_URL)

const db = enabled
  ? new PrismaClient({ datasources: { db: { url: TEST_URL! } } })
  : (null as unknown as PrismaClient)

const RUN = { skip: enabled ? undefined : "Mode Docker ou base jetable non définie" }

const PENDING_UNIQUE_SQL = readFileSync(
  join(
    process.cwd(),
    "prisma/migrations/20260724120100_booking_pending_gmail_unique/migration.sql"
  ),
  "utf8"
)

const ACCOMMODATION_GMAIL_SOURCE_SQL = readFileSync(
  join(
    process.cwd(),
    "prisma/migrations/20260724120200_booking_accommodation_gmail_source/migration.sql"
  ),
  "utf8"
)

describe("booking gmail lifecycle — intégration PG", RUN, () => {
  let companyId = ""
  let companyB = ""
  let teamId = ""
  let adminId = ""
  const life = () => new BookingGmailMessageLifecycle(db)

  before(async () => {
    process.env.BOOKING_GMAIL_MAX_ATTEMPTS = "3"
    process.env.BOOKING_GMAIL_PROCESSING_STALE_MS = String(15 * 60 * 1000)
    const suffix = `bk_${Date.now()}`
    const co = await db.company.create({
      data: { name: `Booking Test ${suffix}`, slug: `bk-${suffix}` },
    })
    companyId = co.id
    const co2 = await db.company.create({
      data: { name: `Booking Test B ${suffix}`, slug: `bk-b-${suffix}` },
    })
    companyB = co2.id
    const admin = await db.user.create({
      data: {
        email: `admin-${suffix}@test.local`,
        name: "Admin",
        password: "hash",
        role: "ADMIN",
        companyId,
      },
    })
    adminId = admin.id
    const employee = await db.employee.create({
      data: {
        userId: admin.id,
        companyId,
        firstName: "Makram",
        lastName: "Leader",
      },
    })
    const team = await db.team.create({
      data: {
        name: "Makram",
        companyId,
        active: true,
        leaderId: employee.id,
      },
    })
    teamId = team.id
  })

  after(async () => {
    if (!enabled) return
    await db.processedGmailMessage.deleteMany({
      where: { companyId: { in: [companyId, companyB] } },
    })
    await db.pendingAccommodation.deleteMany({
      where: { companyId: { in: [companyId, companyB] } },
    })
    await db.accommodation.deleteMany({
      where: { companyId: { in: [companyId, companyB] } },
    })
    await db.notification.deleteMany({
      where: { companyId: { in: [companyId, companyB] } },
    })
    await db.team.deleteMany({ where: { companyId: { in: [companyId, companyB] } } })
    await db.employee.deleteMany({ where: { companyId: { in: [companyId, companyB] } } })
    await db.user.deleteMany({ where: { companyId: { in: [companyId, companyB] } } })
    await db.company.deleteMany({ where: { id: { in: [companyId, companyB] } } })
    await db.$disconnect()
  })

  it("1. migration pending unique : aucun DELETE silencieux", () => {
    assert.equal(/^\s*DELETE\b/im.test(PENDING_UNIQUE_SQL), false)
    assert.match(PENDING_UNIQUE_SQL, /RAISE EXCEPTION/)
    assert.match(PENDING_UNIQUE_SQL, /Aucun(e)? suppression|Aucune suppression/i)
  })

  it("1b. migration accommodation gmailSource : préflight, pas de DELETE, NULL exclus", () => {
    assert.equal(/^\s*DELETE\b/im.test(ACCOMMODATION_GMAIL_SOURCE_SQL), false)
    assert.match(ACCOMMODATION_GMAIL_SOURCE_SQL, /RAISE EXCEPTION/)
    assert.match(
      ACCOMMODATION_GMAIL_SOURCE_SQL,
      /gmailSourceMessageId"\s+IS NOT NULL/
    )
    assert.match(
      ACCOMMODATION_GMAIL_SOURCE_SQL,
      /CREATE UNIQUE INDEX "accommodations_companyId_gmailSourceMessageId_key"/
    )
  })

  // Exécuter le vrai bloc de prévol sur une copie de structure sans index.
  // Les inserts visent explicitement pg_temp. Aucun index partagé ne change, même après un échec.
  async function checkDuplicates(table: "pending_accommodations" | "accommodations", seed: string) {
    const migration = table === "pending_accommodations" ? PENDING_UNIQUE_SQL : ACCOMMODATION_GMAIL_SOURCE_SQL
    const blocks = migration.match(/^DO \$\$[\s\S]*?^END \$\$;/gm)
    assert.ok(blocks && blocks.length === 1)
    const preflight = blocks[0]!
    return db.$transaction(async tx => {
      await tx.$executeRawUnsafe(`CREATE TEMP TABLE "${table}" (LIKE public."${table}" INCLUDING DEFAULTS) ON COMMIT DROP`)
      await tx.$executeRawUnsafe("SET LOCAL search_path = pg_temp, pg_catalog")
      await tx.$executeRawUnsafe(seed)
      const snapshot = () => tx.$queryRawUnsafe<Array<{ value: string }>>(
        `SELECT row_to_json(t)::text AS value FROM pg_temp."${table}" AS t ORDER BY id`
      )
      const before = await snapshot()
      assert.equal(before.length, 2)
      await tx.$executeRawUnsafe("SAVEPOINT controle_doublons")
      await assert.rejects(() => tx.$executeRawUnsafe(preflight), new RegExp(
        "C-BOOK-001: 1 groupe\\(s\\) de doublons " + table
      ))
      await tx.$executeRawUnsafe("ROLLBACK TO SAVEPOINT controle_doublons")
      const after = await snapshot()
      assert.deepEqual(after, before)
      return after.map(r => JSON.parse(r.value))
    })
  }

  it("2. contrôle SQL doublons échoue proprement sans perdre de lignes", async () => {
    const rows = await checkDuplicates("pending_accommodations", `
      INSERT INTO pg_temp.pending_accommodations
        (id,"companyId","gmailMessageId","idempotencyKey","sourceKind","propertyName",address,status,"updatedAt")
      VALUES ('p1','a','dup','gmail:dup','GMAIL','Ancien','1 rue A','PENDING',now()),
             ('p2','a','dup','gmail:dup:bis','GMAIL','Récent corrigé','2 rue B','CONFIRMED',now())`)
    assert.deepEqual(rows.map(row => [row.id, row.propertyName]), [["p1", "Ancien"], ["p2", "Récent corrigé"]])
  })

  it("3+4. deux pending divergents + relation conservée (pas de DELETE)", async () => {
    const rows = await checkDuplicates("pending_accommodations", `
      INSERT INTO pg_temp.pending_accommodations
        (id,"companyId","gmailMessageId","idempotencyKey","sourceKind",status,"accommodationId","confirmedAt","updatedAt")
      VALUES ('p1','a','dup','gmail:dup','GMAIL','PENDING',NULL,NULL,now()),
             ('p2','a','dup','gmail:dup:bis','GMAIL','CONFIRMED','acc_linked_fake',now(),now())`)
    assert.equal(rows[0].status, "PENDING")
    assert.equal(rows[0].accommodationId, null)
    assert.equal(rows[1].status, "CONFIRMED")
    assert.equal(rows[1].accommodationId, "acc_linked_fake")
    assert.ok(rows[1].confirmedAt)
  })

  it("5+6. bookingReference métier libre ; clé technique séparée", async () => {
    const msg = `m_acc_ref_${Date.now()}`
    await life().claimForProcessing(companyId, msg)
    const row = await life().markSucceededInTransaction(
      { companyId, messageId: msg },
      async (tx) => {
        const r = await createOrGetBookingScanResult(tx, {
          companyId,
          messageId: msg,
          snippet: "snippet",
          parsed: {
            propertyName: "Villa",
            address: "5 avenue Victor Hugo",
            city: "Paris",
            zipCode: "75016",
            startDate: "2026-09-01",
            endDate: "2026-09-10",
            doorCode: "1234",
            contactName: "Hote",
            contactPhone: null,
            notes: null,
            teamName: "Makram",
            bookingReference: "BK-REAL-999",
          },
          matchedTeamId: teamId,
          adminId,
        })
        return { resultType: r.resultType, resultEntityId: r.resultEntityId }
      },
      db
    )
    const acc = await db.accommodation.findUniqueOrThrow({
      where: { id: row.resultEntityId! },
    })
    assert.equal(acc.bookingReference, "BK-REAL-999")
    assert.equal(acc.gmailSourceMessageId, msg)
    assert.equal(acc.source, "gmail-scan")
    assert.equal(acc.bookingReference?.startsWith("gmail:"), false)
  })

  it("7. rejeu Accommodation sans doublon", async () => {
    const msg = `m_acc_replay_${Date.now()}`
    await life().claimForProcessing(companyId, msg)
    await life().markSucceededInTransaction(
      { companyId, messageId: msg },
      async (tx) => {
        const r = await createOrGetBookingScanResult(tx, {
          companyId,
          messageId: msg,
          snippet: "s",
          parsed: {
            propertyName: "V",
            address: "9 rue Replay",
            city: null,
            zipCode: null,
            startDate: "2026-12-01",
            endDate: "2026-12-05",
            doorCode: null,
            contactName: null,
            contactPhone: null,
            notes: null,
            teamName: "Makram",
          },
          matchedTeamId: teamId,
          adminId,
        })
        return { resultType: r.resultType, resultEntityId: r.resultEntityId }
      },
      db
    )
    await db.processedGmailMessage.update({
      where: { companyId_messageId: { companyId, messageId: msg } },
      data: { status: "PROCESSING", succeededAt: null },
    })
    const second = await life().markSucceededInTransaction(
      { companyId, messageId: msg },
      async (tx) => {
        const r = await createOrGetBookingScanResult(tx, {
          companyId,
          messageId: msg,
          snippet: "s",
          parsed: {
            propertyName: "V",
            address: "9 rue Replay",
            city: null,
            zipCode: null,
            startDate: "2026-12-01",
            endDate: "2026-12-05",
            doorCode: null,
            contactName: null,
            contactPhone: null,
            notes: null,
            teamName: "Makram",
          },
          matchedTeamId: teamId,
          adminId,
        })
        assert.equal(r.createdNew, false)
        return { resultType: r.resultType, resultEntityId: r.resultEntityId }
      },
      db
    )
    assert.equal(second.status, "SUCCEEDED")
    assert.equal(
      await db.accommodation.count({
        where: { companyId, gmailSourceMessageId: msg },
      }),
      1
    )
  })

  it("8. rejeu PendingAccommodation sans doublon", async () => {
    const msg = `m_pend_replay_${Date.now()}`
    await life().claimForProcessing(companyId, msg)
    await life().markSucceededInTransaction(
      { companyId, messageId: msg },
      async (tx) => {
        const r = await createOrGetBookingScanResult(tx, {
          companyId,
          messageId: msg,
          snippet: "a",
          parsed: {
            propertyName: "X",
            address: "1 rue A",
            city: null,
            zipCode: null,
            startDate: "2026-10-01",
            endDate: "2026-10-02",
            doorCode: null,
            contactName: null,
            contactPhone: null,
            notes: null,
            teamName: null,
          },
          matchedTeamId: null,
          adminId,
        })
        return { resultType: r.resultType, resultEntityId: r.resultEntityId }
      },
      db
    )
    await db.processedGmailMessage.update({
      where: { companyId_messageId: { companyId, messageId: msg } },
      data: { status: "PROCESSING", succeededAt: null },
    })
    await life().markSucceededInTransaction(
      { companyId, messageId: msg },
      async (tx) => {
        const r = await createOrGetBookingScanResult(tx, {
          companyId,
          messageId: msg,
          snippet: "a",
          parsed: {
            propertyName: "X",
            address: "1 rue A",
            city: null,
            zipCode: null,
            startDate: "2026-10-01",
            endDate: "2026-10-02",
            doorCode: null,
            contactName: null,
            contactPhone: null,
            notes: null,
            teamName: null,
          },
          matchedTeamId: null,
          adminId,
        })
        assert.equal(r.createdNew, false)
        return { resultType: r.resultType, resultEntityId: r.resultEntityId }
      },
      db
    )
    assert.equal(
      await db.pendingAccommodation.count({ where: { companyId, gmailMessageId: msg } }),
      1
    )
  })

  it("9. isolation deux tenants même messageId", async () => {
    const msg = `shared_${Date.now()}`
    const a = await life().claimForProcessing(companyId, msg)
    const b = await life().claimForProcessing(companyB, msg)
    assert.equal(a.action, "CLAIMED")
    assert.equal(b.action, "CLAIMED")
  })

  it("10. crash/retry transactionnel — rollback puis un seul résultat", async () => {
    const msg = `m_tx_${Date.now()}`
    await life().claimForProcessing(companyId, msg)
    await assert.rejects(
      () =>
        life().markSucceededInTransaction(
          { companyId, messageId: msg },
          async () => {
            throw new Error("SIMULATED_CREATE_FAIL")
          },
          db
        ),
      /SIMULATED_CREATE_FAIL/
    )
    assert.equal(
      (await db.processedGmailMessage.findUniqueOrThrow({
        where: { companyId_messageId: { companyId, messageId: msg } },
      })).status,
      "PROCESSING"
    )
    await life().markFailure({
      companyId,
      messageId: msg,
      error: new Error("timeout"),
    })
    await db.processedGmailMessage.update({
      where: { companyId_messageId: { companyId, messageId: msg } },
      data: { nextRetryAt: new Date(Date.now() - 1000) },
    })
    const claim = await life().claimForProcessing(companyId, msg)
    assert.equal(claim.action, "CLAIMED")
    await life().markSucceededInTransaction(
      { companyId, messageId: msg },
      async (tx) => {
        const r = await createOrGetBookingScanResult(tx, {
          companyId,
          messageId: msg,
          snippet: "s",
          parsed: {
            propertyName: "P",
            address: "3 rue T",
            city: null,
            zipCode: null,
            startDate: "2026-11-01",
            endDate: "2026-11-02",
            doorCode: null,
            contactName: null,
            contactPhone: null,
            notes: null,
            teamName: null,
          },
          matchedTeamId: null,
          adminId,
        })
        return { resultType: r.resultType, resultEntityId: r.resultEntityId }
      },
      db
    )
    assert.equal(
      await db.pendingAccommodation.count({ where: { companyId, gmailMessageId: msg } }),
      1
    )
  })

  it("11. compatibilité ligne historique SUCCEEDED (R1)", async () => {
    const msg = `hist_${Date.now()}`
    await db.processedGmailMessage.create({
      data: {
        companyId,
        messageId: msg,
        status: "SUCCEEDED",
        attemptCount: 1,
        succeededAt: new Date("2026-01-01"),
        processedAt: new Date("2026-01-01"),
      },
    })
    const claim = await life().claimForProcessing(companyId, msg)
    assert.deepEqual(claim, { action: "SKIP", reason: "SUCCEEDED" })
  })

  it("concurrency claims + Accommodation sans bookingReference technique", async () => {
    const msg = `conc_${Date.now()}`
    const [a, b] = await Promise.all([
      life().claimForProcessing(companyId, msg),
      life().claimForProcessing(companyId, msg),
    ])
    assert.equal([a, b].filter((x) => x.action === "CLAIMED").length, 1)

    const claimed = a.action === "CLAIMED" ? a : b
    assert.equal(claimed.action, "CLAIMED")

    await life().markSucceededInTransaction(
      { companyId, messageId: msg },
      async (tx) => {
        const r = await createOrGetBookingScanResult(tx, {
          companyId,
          messageId: msg,
          snippet: "s",
          parsed: {
            propertyName: "NoRef",
            address: "8 rue Z",
            city: null,
            zipCode: null,
            startDate: "2026-08-01",
            endDate: "2026-08-03",
            doorCode: null,
            contactName: null,
            contactPhone: null,
            notes: null,
            teamName: "Makram",
          },
          matchedTeamId: teamId,
          adminId,
        })
        return { resultType: r.resultType, resultEntityId: r.resultEntityId }
      },
      db
    )
    const acc = await db.accommodation.findFirstOrThrow({
      where: { companyId, gmailSourceMessageId: msg },
    })
    assert.equal(acc.bookingReference, null)
  })

  it("claim createMany: inconnu → CLAIMED isNew; SUCCEEDED → SKIP sans mutation statut", async () => {
    const msg = `cm_new_${Date.now()}`
    const claim = await life().claimForProcessing(companyId, msg)
    assert.equal(claim.action, "CLAIMED")
    if (claim.action === "CLAIMED") {
      assert.equal(claim.isNew, true)
      assert.equal(claim.record.status, "PROCESSING")
      assert.ok(claim.record.id, "record.id doit être non vide (ligne PG réelle)")
      assert.notEqual(claim.record.id, "")
    }
    const row = await db.processedGmailMessage.findUniqueOrThrow({
      where: { companyId_messageId: { companyId, messageId: msg } },
    })
    assert.equal(row.status, "PROCESSING")
    assert.equal(row.attemptCount, 1)
    if (claim.action === "CLAIMED") {
      assert.equal(claim.record.id, row.id)
    }

    await db.processedGmailMessage.update({
      where: { id: row.id },
      data: {
        status: "SUCCEEDED",
        succeededAt: new Date(),
        resultType: "ACCOMMODATION",
        resultEntityId: "acc_cm",
      },
    })
    const again = await life().claimForProcessing(companyId, msg)
    assert.deepEqual(again, { action: "SKIP", reason: "SUCCEEDED" })
    const after = await db.processedGmailMessage.findUniqueOrThrow({
      where: { id: row.id },
    })
    assert.equal(after.status, "SUCCEEDED")
    assert.equal(after.resultEntityId, "acc_cm")
  })

  it("markFailure n'écrase pas SUCCEEDED après course statut", async () => {
    const msg = `m_race_${Date.now()}`
    await life().claimForProcessing(companyId, msg)
    await assert.rejects(
      () =>
        life().markSucceededInTransaction(
          { companyId, messageId: msg },
          async (tx) => {
            const r = await createOrGetBookingScanResult(tx, {
              companyId,
              messageId: msg,
              snippet: "s",
              parsed: {
                propertyName: "P",
                address: "1 rue X",
                city: null,
                zipCode: null,
                startDate: "2026-11-01",
                endDate: "2026-11-02",
                doorCode: null,
                contactName: null,
                contactPhone: null,
                notes: null,
                teamName: null,
              },
              matchedTeamId: null,
              adminId,
            })
            await tx.processedGmailMessage.update({
              where: { companyId_messageId: { companyId, messageId: msg } },
              data: {
                status: "SUCCEEDED",
                succeededAt: new Date(),
                resultType: r.resultType,
                resultEntityId: r.resultEntityId,
              },
            })
            return { resultType: r.resultType, resultEntityId: r.resultEntityId }
          },
          db
        ),
      new RegExp(BOOKING_GMAIL_SUCCESS_STATUS_UPDATE_FAILED)
    )
    assert.equal(
      (
        await db.processedGmailMessage.findUniqueOrThrow({
          where: { companyId_messageId: { companyId, messageId: msg } },
        })
      ).status,
      "PROCESSING"
    )
    assert.equal(
      await db.pendingAccommodation.count({ where: { companyId, gmailMessageId: msg } }),
      0
    )
  })

  it("12. stale reclaim PROCESSING → worker B → un seul résultat SUCCEEDED", async () => {
    const msg = `stale_pg_${Date.now()}`
    const claimA = await life().claimForProcessing(companyId, msg)
    assert.equal(claimA.action, "CLAIMED")
    if (claimA.action === "CLAIMED") {
      assert.equal(claimA.record.status, "PROCESSING")
      assert.equal(claimA.record.attemptCount, 1)
    }

    const staleAt = new Date(Date.now() - 20 * 60 * 1000)
    await db.processedGmailMessage.update({
      where: { companyId_messageId: { companyId, messageId: msg } },
      data: { lastAttemptAt: staleAt, firstAttemptAt: staleAt },
    })

    // Worker A encore "en vol" frais serait IN_FLIGHT ; ici PROCESSING expiré → reclaim B
    const stillFresh = await life().claimForProcessing(
      companyId,
      msg,
      new Date(staleAt.getTime() + 60_000)
    )
    assert.equal(stillFresh.action, "SKIP")
    assert.equal(stillFresh.action === "SKIP" && stillFresh.reason, "IN_FLIGHT")

    const claimB = await life().claimForProcessing(companyId, msg)
    assert.equal(claimB.action, "CLAIMED")
    if (claimB.action === "CLAIMED") {
      assert.equal(claimB.isNew, false)
      assert.equal(claimB.record.attemptCount, 2)
      assert.equal(claimB.record.status, "PROCESSING")
    }

    await life().markSucceededInTransaction(
      { companyId, messageId: msg },
      async (tx) => {
        const r = await createOrGetBookingScanResult(tx, {
          companyId,
          messageId: msg,
          snippet: "stale",
          parsed: {
            propertyName: "Stale Villa",
            address: "4 rue Stale",
            city: null,
            zipCode: null,
            startDate: "2026-12-10",
            endDate: "2026-12-12",
            doorCode: null,
            contactName: null,
            contactPhone: null,
            notes: null,
            teamName: null,
          },
          matchedTeamId: null,
          adminId,
        })
        return { resultType: r.resultType, resultEntityId: r.resultEntityId }
      },
      db
    )

    const final = await db.processedGmailMessage.findUniqueOrThrow({
      where: { companyId_messageId: { companyId, messageId: msg } },
    })
    assert.equal(final.status, "SUCCEEDED")
    assert.equal(
      await db.pendingAccommodation.count({ where: { companyId, gmailMessageId: msg } }),
      1
    )
    assert.equal(
      await db.accommodation.count({ where: { companyId, gmailSourceMessageId: msg } }),
      0
    )

    const afterSuccess = await life().claimForProcessing(companyId, msg)
    assert.deepEqual(afterSuccess, { action: "SKIP", reason: "SUCCEEDED" })
  })

  it("13. PERMANENTLY_IGNORED → nouveau passage cron → aucun retry ni création métier", async () => {
    const msg = `perm_pg_${Date.now()}`
    await life().claimForProcessing(companyId, msg)
    await life().markPermanentIgnored(
      companyId,
      msg,
      permanentBookingError("NO_USEFUL_BOOKING_DATA", "aucune donnée utile (test PG)")
    )

    const pass1 = await life().claimForProcessing(companyId, msg)
    assert.deepEqual(pass1, { action: "SKIP", reason: "PERMANENTLY_IGNORED" })

    const pass2 = await life().claimForProcessing(companyId, msg)
    assert.deepEqual(pass2, { action: "SKIP", reason: "PERMANENTLY_IGNORED" })

    const row = await db.processedGmailMessage.findUniqueOrThrow({
      where: { companyId_messageId: { companyId, messageId: msg } },
    })
    assert.equal(row.status, "PERMANENTLY_IGNORED")
    assert.equal(row.attemptCount, 1)
    assert.equal(
      await db.pendingAccommodation.count({ where: { companyId, gmailMessageId: msg } }),
      0
    )
    assert.equal(
      await db.accommodation.count({ where: { companyId, gmailSourceMessageId: msg } }),
      0
    )
  })

  it("2b. préflight Accommodation doublons → refus, aucune suppression", async () => {
    const rows = await checkDuplicates("accommodations", `
      INSERT INTO pg_temp.accommodations
        (id,"companyId","teamId","createdById","startDate","endDate",address,"gmailSourceMessageId",source,"updatedAt")
      VALUES ('a1','a','team','admin','2026-10-01','2026-10-05','10 rue Dup A','dup','gmail-scan',now()),
             ('a2','a','team','admin','2026-10-10','2026-10-15','11 rue Dup B','dup','gmail-scan',now())`)
    assert.deepEqual(rows.map(r => [r.id, r.address, r.gmailSourceMessageId]), [
      ["a1", "10 rue Dup A", "dup"], ["a2", "11 rue Dup B", "dup"],
    ])
  })
})
