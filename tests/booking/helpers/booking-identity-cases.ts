// Même SQL de vérification pour le banc Docker officiel et la contre-épreuve embarquée.
import assert from "node:assert/strict"
import { readdirSync } from "node:fs"
import { join } from "node:path"

export const target = "20260802120000_booking_identity_tenant_isolation"
export const root = join(process.cwd(), "prisma", "migrations")
export const history = readdirSync(root, { withFileTypes: true })
  .filter(e => e.isDirectory()).map(e => e.name).sort()
export const position = history.indexOf(target)
export const cases = {
  A: "N8N, Agent et Gmail prouvé, clés et index",
  B: "Agent historique non classifiable, annulation intégrale",
  C: "N8N et Agent ambigus, correction puis reprise sur la même base",
}

export type Scenario = keyof typeof cases
interface MigrationPort {
  execute(sql: string): Promise<void>
  lines(sql: string): Promise<string[]>
  migrate(): Promise<void>
  resolveRollback(): Promise<void>
}

const indexes = `SELECT indexname FROM pg_indexes WHERE schemaname='public' AND indexname IN
  ('pending_accommodations_companyId_idempotencyKey_key','accommodations_companyId_bookingReference_key')
  AND indexdef LIKE 'CREATE UNIQUE INDEX%' ORDER BY indexname`
const nullable = `SELECT is_nullable FROM information_schema.columns WHERE table_schema='public'
  AND table_name='pending_accommodations' AND column_name='gmailMessageId'`
const snapshot = `SELECT row_to_json(p)::text FROM pending_accommodations p ORDER BY id`
const originalIndex = `SELECT indexdef FROM pg_indexes WHERE schemaname='public' AND tablename='accommodations'
  AND indexname='accommodations_bookingReference_key'`
const noStructure = `SELECT
  (SELECT count(*) FROM pg_type WHERE typname='PendingAccommodationSourceKind') +
  (SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='pending_accommodations'
   AND column_name IN ('sourceKind','externalSourceId','idempotencyKey')) AS n`
const sources = `SELECT concat_ws('|',id,"sourceKind"::text,"idempotencyKey",coalesce("gmailMessageId",'-'),
  coalesce("externalSourceId",'-')) FROM pending_accommodations ORDER BY id`
const nominal = `
 INSERT INTO processed_gmail_messages (id,"companyId","messageId","processedAt",status,"attemptCount","updatedAt")
 VALUES ('pg_g','c_mig','18f0gmailproven01',NOW(),'SUCCEEDED',1,NOW());
 INSERT INTO pending_accommodations (id,"companyId","gmailMessageId","rawEmailSnippet",status,"createdAt","updatedAt")
 VALUES ('p_n8n','c_mig','BK-N8N','[n8n] Hotel — ref: BK-N8N','PENDING',NOW(),NOW()),
        ('p_agent','c_mig','agent-1719000000000','email agent body','PENDING',NOW(),NOW()),
        ('p_gmail','c_mig','18f0gmailproven01','Booking confirmation','PENDING',NOW(),NOW());`

export async function checkBookingMigration(port: MigrationPort, scenario: Scenario) {
  assert.ok(position > 0)
  await port.execute(`INSERT INTO companies (id,name,slug,"createdAt","updatedAt")
    VALUES ('c_mig','Mig','mig',NOW(),NOW());`)
  if (scenario !== "A") {
    const bad = scenario === "B"
      ? "'p_hist','c_mig','BK-AGENT-OLD','Corps email agent sans marqueur n8n'"
      : "'p_amb','c_mig','agent-1719000000099','[n8n] ambiguous'"
    await port.execute(`INSERT INTO pending_accommodations
      (id,"companyId","gmailMessageId","rawEmailSnippet",status,"createdAt","updatedAt")
      VALUES (${bad},'PENDING',NOW(),NOW())`)
    // En B, les trois lignes valides sont reclassées avant que le contrôle final échoue.
    if (scenario === "B") await port.execute(nominal)
    const before = await port.lines(snapshot)
    const indexBefore = await port.lines(originalIndex)
    assert.equal(before.length, scenario === "B" ? 4 : 1)
    assert.equal(indexBefore.length, 1)
    assert.deepEqual(await port.lines(nullable), ["NO"])
    assert.deepEqual(await port.lines(noStructure), ["0"])
    await assert.rejects(() => port.migrate(), scenario === "B"
      ? /BKG-FINAL-2:.*non classifiables/i : /BKG-FINAL-2:.*N8N\+Agent/i)
    assert.deepEqual(await port.lines(nullable), ["NO"])
    assert.deepEqual(await port.lines(noStructure), ["0"])
    assert.deepEqual(await port.lines(indexes), [])
    assert.deepEqual(await port.lines(originalIndex), indexBefore)
    assert.deepEqual(await port.lines(snapshot), before)
    if (scenario === "B") return
    // Seule la donnée fictive est corrigée. Réutiliser la base qui vient de refuser la migration.
    await port.execute(`UPDATE pending_accommodations SET "rawEmailSnippet"='agent confirmé' WHERE id='p_amb'`)
    await port.resolveRollback()
  }
  await port.execute(nominal)
  await port.migrate()
  assert.deepEqual(await port.lines(nullable), ["YES"])
  const expected = [
    "p_agent|AGENT|agent:agent-1719000000000|-|-",
    "p_gmail|GMAIL|gmail:18f0gmailproven01|18f0gmailproven01|-",
    "p_n8n|N8N|n8n:BK-N8N|-|BK-N8N",
  ]
  if (scenario === "C") expected.splice(1, 0, "p_amb|AGENT|agent:agent-1719000000099|-|-")
  assert.deepEqual(await port.lines(sources), expected)
  assert.deepEqual(await port.lines(originalIndex), [])
  assert.deepEqual(await port.lines(indexes), [
    "accommodations_companyId_bookingReference_key", "pending_accommodations_companyId_idempotencyKey_key",
  ])
}
