/**
 * RGPD : effacement du contenu des demandes clients reçues par e-mail, non transformées, de plus de 12 mois.
 * Données synthétiques, aucune base.
 */
process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test"

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import { ACQUISITION_EMAIL_RETENTION_MONTHS, isAcquisitionEmailsPurgeEnabled, purgeExpiredAcquisitionEmails } from "@/lib/acquisition/acquisition-email-retention"
import { GET } from "@/app/api/cron/acquisition-emails-retention/route"

function fakeDb(counts = { contents: BigInt(3), messages: BigInt(4), drafts: BigInt(2) }) {
  const sql: string[] = []
  return { sql, db: { $queryRaw: (async (s: TemplateStringsArray) => { sql.push(s.join("?")); return [counts] }) as never } }
}
const req = (auth?: string) => new Request("https://x/api/cron/acquisition-emails-retention", { headers: auth ? { authorization: auth } : {} })
const FLAG = { ACQUISITION_EMAILS_PURGE_ENABLED: "true" }

describe("purge des e-mails reçus non transformés en chantier", () => {
  it("drapeau : seule la valeur exacte \"true\" active", () => {
    assert.equal(isAcquisitionEmailsPurgeEnabled({}), false)
    assert.equal(isAcquisitionEmailsPurgeEnabled({ ACQUISITION_EMAILS_PURGE_ENABLED: "1" }), false)
    assert.equal(isAcquisitionEmailsPurgeEnabled(FLAG), true)
  })
  it("une seule instruction : âge par la base, jamais un chantier, une opportunité ou un document", async () => {
    const { db, sql } = fakeDb()
    assert.deepEqual(await purgeExpiredAcquisitionEmails(db), { contentsDeleted: 3, messagesCleared: 4, draftsCleared: 2 })
    assert.equal(ACQUISITION_EMAIL_RETENTION_MONTHS, 12)
    assert.equal(sql.length, 1)
    const q = sql[0].replace(/\s+/g, " ").trim()
    assert.match(q, /m\."receivedAt" < \(now\(\) AT TIME ZONE 'UTC'\) - make_interval\(months => \?::int\)/)
    assert.match(q, /d\."createdWorksiteId" IS NULL AND d\."status"::text IN \('REJECTED', 'FAILED', 'OBSOLETE'\)/)
    assert.match(q, /m\."status"::text NOT IN \('RECEIVED', 'ELIGIBLE', 'PROCESSING'\)/)
    assert.match(q, /NOT EXISTS \(SELECT 1 FROM "opportunities" o WHERE o\."consultationDraftId" = d\."id"\)/)
    assert.match(q, /JOIN "documents" doc ON doc\."sourceAcquisitionAttachmentId" = a\."id"/)
    assert.match(q, /DELETE FROM "acquisition_message_contents" c USING "expired" e/)
    assert.match(q, /UPDATE "acquisition_messages" m SET "rawMetadata" = NULL/)
    assert.match(q, /UPDATE "worksite_import_drafts" d SET "proposedClientName" = NULL/)
    // Jamais de suppression de message, de brouillon ni de pièce jointe ; aucun chantier ni document modifié.
    assert.doesNotMatch(q, /DELETE FROM "(acquisition_messages|worksite_import_drafts|acquisition_attachments|documents|worksites)"/)
    assert.doesNotMatch(q, /UPDATE "(worksites|documents|opportunities|acquisition_attachments)"/)
    assert.doesNotMatch(q, /"createdWorksiteId" = NULL|"status" =/)
  })
  it("route : refus sans secret, rien si éteint, compteurs si allumé", async () => {
    const prev = process.env.CRON_SECRET
    process.env.CRON_SECRET = "s3cret"
    try {
      const a = fakeDb(); assert.equal((await GET(req(), undefined, { db: a.db, env: FLAG })).status, 401); assert.equal(a.sql.length, 0)
      const w = fakeDb(); assert.equal((await GET(req("Bearer faux"), undefined, { db: w.db, env: FLAG })).status, 401); assert.equal(w.sql.length, 0)
      const b = fakeDb(); const off = await GET(req("Bearer s3cret"), undefined, { db: b.db, env: {} })
      assert.deepEqual(await off.json(), { status: "SKIPPED", reason: "DISABLED" }); assert.equal(b.sql.length, 0)
      const c = fakeDb({ contents: BigInt(1), messages: BigInt(2), drafts: BigInt(0) }); const on = await GET(req("Bearer s3cret"), undefined, { db: c.db, env: FLAG })
      assert.deepEqual(await on.json(), { status: "SUCCESS", contentsDeleted: 1, messagesCleared: 2, draftsCleared: 0 })
    } finally { process.env.CRON_SECRET = prev }
  })
  it("planifié une fois par jour dans vercel.json", () => {
    const v = JSON.parse(readFileSync("vercel.json", "utf8")) as { crons: Array<{ path: string; schedule: string }> }
    const e = v.crons.filter((x) => x.path === "/api/cron/acquisition-emails-retention")
    assert.equal(e.length, 1); assert.match(e[0].schedule, /^\d+ \d+ \* \* \*$/)
  })
})
