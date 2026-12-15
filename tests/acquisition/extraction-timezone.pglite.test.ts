/**
 * SQL réel du sélecteur, sans réseau. Les tables temporaires reprennent les types du schéma
 * migré, sans les contraintes métier vérifiées séparément sur PostgreSQL. Comme avec Prisma,
 * un paramètre Date est transmis en tant que timestamptz. Lancer sous TZ=UTC puis Europe/Paris.
 */
import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
import { createRequire } from "node:module"
import { join } from "node:path"
import { after, before, test } from "node:test"
import { Prisma, type PrismaClient } from "@prisma/client"
import { AcquisitionExtractionCronSelectionRepository } from "@/lib/acquisition/extraction/extraction-cron.selection.repository"

type Engine = {
  exec(sql: string): Promise<unknown>
  query(sql: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>
  close(): Promise<void>
}
let pg: Engine
before(async () => {
  const dir = process.env.V3_PGLITE_DIR
  if (!dir) throw new Error("V3_PGLITE_DIR requis, moteur de test hors dépôt")
  const load = createRequire(join(dir, "package.json"))
  pg = await load("@electric-sql/pglite").PGlite.create()
  for (const name of readdirSync("prisma/migrations").filter(n => n !== "migration_lock.toml").sort()) {
    await pg.exec(readFileSync(join("prisma/migrations", name, "migration.sql"), "utf8"))
  }
  for (const table of ["worksite_import_drafts", "acquisition_message_contents", "acquisition_attachments", "company_settings"]) {
    await pg.exec(`CREATE TEMP TABLE "${table}" AS SELECT * FROM public."${table}" WITH NO DATA`)
  }
})
after(async () => { await pg?.close() })

// Seule la liaison des paramètres est adaptée. Les deux requêtes et leur prédicat proviennent du dépôt.
const repo = new AcquisitionExtractionCronSelectionRepository({
  async $queryRaw(parts: TemplateStringsArray, ...args: unknown[]) {
    const query = Prisma.sql(parts, ...args)
    const sql = query.text.replace(/\$(\d+)/g, (token, n) =>
      query.values[Number(n) - 1] instanceof Date ? token + "::timestamptz" : token)
    return (await pg.query(sql, query.values.map(v => v instanceof Date ? v.toISOString() : v))).rows
  },
} as unknown as PrismaClient)

for (const zone of ["UTC", "Europe/Paris"]) {
  for (const instant of ["2026-01-15T10:00:00.250Z", "2026-07-15T10:00:00.250Z"]) {
    test(`reprises à la milliseconde — ${zone}, ${instant}`, async () => {
      await pg.exec(`SET TIME ZONE '${zone}'; TRUNCATE worksite_import_drafts, acquisition_message_contents, company_settings;`)
      const now = new Date(instant)
      const opts = { now, limit: 50, maxAttempts: 3, reclaimTtlMs: 120000 }
      const seed = async (id: string, status: "FAILED" | "EXTRACTING", ms: number, company = "a", code = "PROVIDER_TIMEOUT", retry = true) => {
        const date = new Date(now.getTime() - ms).toISOString().slice(0, -1)
        await pg.query(`INSERT INTO acquisition_message_contents ("companyId", "acquisitionMessageId", "contentHash", "normalizedText")
          VALUES ($1, $2, 'h', 'test')`, [company, id])
        await pg.query(`INSERT INTO worksite_import_drafts
          (id, "companyId", "acquisitionMessageId", "status", "createdAt", "extractionAttemptCount", "lastExtractionErrorAt",
           "extractionStartedAt", "detectionContentHash", "detectionClassification", "extractionRetryable", "lastExtractionErrorCode")
          VALUES ($1,$2,$1,$3,'2025-01-01',1,$4,$4,'h','CONSULTATION',$5,$6)`, [id, company, status, date, retry, code])
      }
      await seed("early", "FAILED", 59999)
      await seed("due", "FAILED", 60000)
      await seed("expired", "EXTRACTING", 120001)
      await seed("boundary", "EXTRACTING", 120000)
      await seed("fresh", "EXTRACTING", 119999)
      await seed("invalid", "FAILED", 60000, "a", "PROVIDER_INVALID_OUTPUT", false)
      await seed("terminal", "FAILED", 60000, "a", "PROVIDER_TIMEOUT", false)
      await seed("other", "FAILED", 60000, "b")
      await seed("not-yet", "FAILED", 30000, "c")
      const ids = async (companyId: string) => (await repo.listEligibleCandidatesForCompany({ ...opts, companyId })).map(r => r.draftId)
      assert.deepEqual(await ids("a"), ["due", "expired", "invalid"])
      assert.deepEqual(await repo.listCompanyIdsWithEligibleExtraction(opts), ["a", "b"])
      await pg.exec(`INSERT INTO company_settings ("companyId","aiEnabled") VALUES ('b',false)`)
      assert.deepEqual(await repo.listCompanyIdsWithEligibleExtraction(opts), ["a"])
      assert.deepEqual(await ids("b"), [], "désactivation entre les deux lectures")
    })
  }
}
