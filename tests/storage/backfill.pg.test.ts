/**
 * Copie Cloudinary → OVH sur une base PostgreSQL JETABLE migrée : vraies requêtes du dépôt (décompte, lot, UPDATE
 * gardé, transaction Acquisition + Document rattaché) et migration 20261224090000_file_storage_relocation (seule la
 * relocalisation est permise par les déclencheurs d'immuabilité ; tout le reste reste refusé).
 *
 * CI : TEST_PG_ADMIN_URL=… sh tests/billing/pg/with-disposable-db.sh ci_storage_backfill npm run test:storage:backfill:pg
 * Local sans PostgreSQL : V3_PGLITE_DIR=<dossier contenant node_modules/@electric-sql/pglite> (historique rejoué).
 */
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync, readdirSync } from "node:fs"
import { createRequire } from "node:module"
import { join } from "node:path"
import { after, before, describe, it } from "node:test"
import { PrismaClient } from "@prisma/client"
import { MemoryObjectStorage } from "@/lib/storage/memory-object-storage"
import { PrismaBackfillRepository } from "@/lib/storage/backfill/prisma-repository"
import { runFileStorageBackfill } from "@/lib/storage/backfill/service"
import { BACKFILL_CATEGORIES, BackfillError, type BackfillSource, type BackfillSourceRef } from "@/lib/storage/backfill/types"

type Db = ConstructorParameters<typeof PrismaBackfillRepository>[0] & {
  $executeRawUnsafe(sql: string): Promise<number>
  $queryRawUnsafe<T = unknown>(sql: string): Promise<T>
  $disconnect(): Promise<void>
}

/** Double minimal de Prisma au-dessus de PGlite (tests locaux uniquement). */
async function pgliteDb(dir: string): Promise<Db> {
  const require = createRequire(join(dir, "package.json"))
  const { PGlite } = require("@electric-sql/pglite") as { PGlite: { create(): Promise<any> } } // eslint-disable-line @typescript-eslint/no-explicit-any
  const pg = await PGlite.create()
  for (const name of readdirSync("prisma/migrations").filter(n => n !== "migration_lock.toml").sort()) {
    await pg.exec(readFileSync(`prisma/migrations/${name}/migration.sql`, "utf8"))
  }
  const wrap = (conn: any): Db => { // eslint-disable-line @typescript-eslint/no-explicit-any
    const text = (strings: TemplateStringsArray) => strings.reduce((sql, part, i) => sql + (i ? `$${i}` : "") + part, "")
    const fail = (error: any) => { throw Object.assign(new Error(`${error?.code ?? ""} ${error?.message ?? error}`), { meta: { code: error?.code } }) } // eslint-disable-line @typescript-eslint/no-explicit-any
    return {
      $queryRaw: (async (strings: TemplateStringsArray, ...values: unknown[]) => (await conn.query(text(strings), values).catch(fail)).rows) as never,
      $executeRaw: (async (strings: TemplateStringsArray, ...values: unknown[]) => (await conn.query(text(strings), values).catch(fail)).affectedRows ?? 0) as never,
      $executeRawUnsafe: async (sql: string) => (await conn.query(sql).catch(fail)).affectedRows ?? 0,
      $queryRawUnsafe: (async (sql: string) => (await conn.query(sql).catch(fail)).rows) as never,
      $transaction: (async (fn: (tx: Db) => Promise<unknown>) => pg.transaction((tx: unknown) => fn(wrap(tx)))) as never,
      $disconnect: async () => { if (conn === pg) await pg.close() },
    }
  }
  return wrap(pg)
}

const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex")
const bytesOf = (text: string) => new TextEncoder().encode(text)
const CLOUD = "https://res.cloudinary.com/demo-cloud"
const IMPORT_ID = `vehicle-imports/${"a".repeat(24)}/${"b".repeat(24)}/12345678-1234-4123-8123-123456789abc`
const IMPORT_ID_2 = `vehicle-imports/${"a".repeat(24)}/${"b".repeat(24)}/22345678-1234-4123-8123-123456789abc`
const ATT_ID = "planificator/bfC/acquisition/bfMsg/bfAtt/bfAtt-0123456789abcdef"
const FILES = {
  doc: bytesOf("%PDF devis"), sig: bytesOf("sig"), avatar: bytesOf("avatar"), receipt: bytesOf("ticket"),
  att: bytesOf("piece jointe"), veh: bytesOf("carte grise"), imp: bytesOf("adresse;ville"), imp2: bytesOf("autre;source"),
}
const VEH_KEY = `planificator/bfC/vehicles/bfTruck/documents/bfVdoc/bfVer-${sha(FILES.veh).slice(0, 16)}.pdf`
const URLS = {
  doc: `${CLOUD}/raw/upload/v1/docs/devis.pdf`,
  sig: `${CLOUD}/image/upload/v1/signatures/s.png`,
  avatar: `${CLOUD}/image/upload/v1/avatars/a.jpg`,
  receipt: `${CLOUD}/image/upload/v1/receipts/r.jpg`,
}

class MapSource implements BackfillSource {
  files = new Map<string, Uint8Array>([
    [URLS.doc, FILES.doc], [URLS.sig, FILES.sig], [URLS.avatar, FILES.avatar], [URLS.receipt, FILES.receipt],
    [ATT_ID, FILES.att], [VEH_KEY, FILES.veh], [IMPORT_ID, FILES.imp], [IMPORT_ID_2, FILES.imp2],
  ])
  isConfigured() { return true }
  async fetch(ref: BackfillSourceRef) {
    const bytes = this.files.get(ref.kind === "public-url" ? ref.url : ref.publicId)
    if (!bytes) throw new BackfillError("SOURCE_NOT_FOUND")
    return { bytes, contentType: null }
  }
}

let db: Db
async function sqlState(sql: string): Promise<string> {
  try { await db.$executeRawUnsafe(sql); return "OK" } catch (error) { return /23514/.test(String((error as Error).message) + String((error as { meta?: { code?: string } }).meta?.code ?? "")) ? "23514" : String((error as Error).message) }
}
async function one<T>(sql: string): Promise<T> { return ((await db.$queryRawUnsafe<T[]>(sql)) as T[])[0] }

before(async () => {
  if (process.env.DATABASE_URL) db = new PrismaClient() as unknown as Db
  else if (process.env.V3_PGLITE_DIR) db = await pgliteDb(process.env.V3_PGLITE_DIR)
  else throw new Error("DATABASE_URL (base PostgreSQL jetable migrée) ou V3_PGLITE_DIR requis")
  const statements = [
    `INSERT INTO companies(id,name,slug,"updatedAt") VALUES ('bfC','Société BF','societe-bf',now())`,
    `INSERT INTO users(id,email,password,"updatedAt") VALUES ('bfU','bf@x.test','x',now())`,
    `INSERT INTO employees(id,"userId","companyId","firstName","lastName","avatarUrl","updatedAt") VALUES ('bfE','bfU','bfC','A','B','${URLS.avatar}',now())`,
    `INSERT INTO clients(id,name,"companyId","updatedAt") VALUES ('bfCli','Client','bfC',now())`,
    `INSERT INTO worksites(id,name,"clientId","companyId","createdById","updatedAt") VALUES ('bfW','Chantier','bfCli','bfC','bfU',now())`,
    `INSERT INTO teams(id,name,"companyId","leaderId","updatedAt") VALUES ('bfT','Équipe','bfC','bfE',now())`,
    `INSERT INTO assignments(id,"worksiteId","teamId",date,"updatedAt") VALUES ('bfA','bfW','bfT','2026-12-01',now())`,
    `INSERT INTO signatures(id,"assignmentId","signedById","signatureUrl") VALUES ('bfSig','bfA','bfE','${URLS.sig}')`,
    `INSERT INTO documents(id,"worksiteId",name,url,"mimeType") VALUES ('bfDoc','bfW','Devis.pdf','${URLS.doc}','application/pdf')`,
    `INSERT INTO documents(id,"worksiteId",name,url) VALUES ('bfDocOvh','bfW','Déjà.pdf','/api/fichiers/companies/bfC/documents/bfW/bfDocOvh.pdf')`,
    `INSERT INTO expense_reports(id,"employeeId","companyId",date,amount,category,description,"receiptUrl","updatedAt") VALUES ('bfExp','bfE','bfC','2026-12-01',12.5,'REPAS','Repas','${URLS.receipt}',now())`,
    `INSERT INTO acquisition_messages(id,"companyId",source,"externalMessageId","senderEmail","senderDomain",subject,"receivedAt","updatedAt") VALUES ('bfMsg','bfC','GMAIL','ext-1','a@b.test','b.test','Sujet',now(),now())`,
    `INSERT INTO acquisition_attachments(id,"companyId","acquisitionMessageId","attachmentKey",filename,"mimeType","sizeBytes",status,"storageUrl","storagePublicId",sha256,"storedAt","updatedAt") VALUES ('bfAtt','bfC','bfMsg','ord:0','Bon.pdf','application/pdf',${FILES.att.byteLength},'STORED','https://res.cloudinary.com/demo-cloud/raw/authenticated/x','${ATT_ID}','${sha(FILES.att)}',now(),now())`,
    `INSERT INTO acquisition_attachments(id,"companyId","acquisitionMessageId","attachmentKey",filename,"mimeType","sizeBytes",status,"storageUrl","storagePublicId",sha256,"storedAt","updatedAt") VALUES ('bfAttOvh','bfC','bfMsg','ord:1','B.pdf','application/pdf',3,'STORED','ovh-s3:k','ovh-s3:companies/bfC/acquisition/bfMsg/bfAttOvh/x.pdf','${"c".repeat(64)}',now(),now())`,
    `INSERT INTO documents(id,"worksiteId",name,url,"storagePublicId","sourceAcquisitionAttachmentId") VALUES ('bfDocBridge','bfW','Bon.pdf',NULL,'${ATT_ID}','bfAtt')`,
    `INSERT INTO trucks(id,matricule,"companyId","updatedAt") VALUES ('bfTruck','AA-123-BF','bfC',now())`,
    `INSERT INTO vehicle_documents(id,"companyId","truckId",category,title,"createdById","createdByNameSnapshot","updatedAt") VALUES ('bfVdoc','bfC','bfTruck','INSURANCE','Attestation','bfU','Admin',now())`,
    `INSERT INTO vehicle_document_versions(id,"companyId","truckId","documentId","versionNumber","storageProvider","storageKey","storageResourceType","storageDeliveryType","originalFilename","mimeType","sizeBytes",sha256,"uploadedById","uploadedByNameSnapshot","idempotencyKey","requestHash") VALUES ('bfVer','bfC','bfTruck','bfVdoc',1,'cloudinary','${VEH_KEY}','raw','authenticated','a.pdf','application/pdf',${FILES.veh.byteLength},'${sha(FILES.veh)}','bfU','Admin','11111111-1111-4111-8111-111111111111','${"b".repeat(64)}')`,
    `INSERT INTO vehicle_address_imports(id,"companyId","truckId","createdById",filename,mime,"sourceHash","storageId",candidates,warnings,status) VALUES ('bfImp','bfC','bfTruck','bfU','a.csv','text/csv','${sha(FILES.imp)}','${IMPORT_ID}','[]','[]','DRAFT')`,
    `INSERT INTO vehicle_address_imports(id,"companyId","truckId","createdById",filename,mime,"sourceHash","storageId",candidates,warnings,status,"reviewedById","reviewedAt",revision) VALUES ('bfImp2','bfC','bfTruck','bfU','b.csv','text/csv','${sha(FILES.imp2)}','${IMPORT_ID_2}','[]','[]','APPROVED','bfU',now(),1)`,
    `INSERT INTO vehicle_address_imports(id,"companyId","truckId","createdById",filename,mime,"sourceHash","storageId",candidates,warnings,status) VALUES ('bfImpPending','bfC','bfTruck','bfU','c.csv','text/csv','${"d".repeat(64)}','pending/abc','[]','[]','PROCESSING')`,
  ]
  for (const sql of statements) await db.$executeRawUnsafe(sql)
})
after(async () => { await db?.$disconnect() })

describe("dépôt PostgreSQL et migration de relocalisation", () => {
  it("décompte : seuls les enregistrements encore chez Cloudinary", async () => {
    const repo = new PrismaBackfillRepository(db)
    const counts = Object.fromEntries(await Promise.all(BACKFILL_CATEGORIES.map(async c => [c, await repo.countRemaining(c)])))
    assert.deepEqual(counts, { documents: 1, signatures: 1, avatars: 1, receipts: 1, acquisition: 1, "vehicle-documents": 1, "vehicle-imports": 2 })
    const docs = await repo.listBatch("documents", 10)
    assert.deepEqual(docs, [{ category: "documents", id: "bfDoc", companyId: "bfC", worksiteId: "bfW", url: URLS.doc, name: "Devis.pdf", mimeType: "application/pdf" }])
    const signatures = await repo.listBatch("signatures", 10)
    assert.deepEqual(signatures, [{ category: "signatures", id: "bfSig", companyId: "bfC", url: URLS.sig }])
  })

  it("avant copie : les déclencheurs refusent toujours les autres changements", async () => {
    assert.equal(await sqlState(`UPDATE vehicle_document_versions SET "storageKey"='autre' WHERE id='bfVer'`), "23514")
    assert.equal(await sqlState(`UPDATE vehicle_document_versions SET "storageProvider"='ovh-s3', "sha256"='${"e".repeat(64)}' WHERE id='bfVer'`), "23514")
    assert.equal(await sqlState(`UPDATE vehicle_address_imports SET "storageId"='ovh-s3:autre' WHERE id='bfImp'`), "23514")
    assert.equal(await sqlState(`UPDATE vehicle_address_imports SET "storageId"='${IMPORT_ID}x' WHERE id='bfImp'`), "23514")
    assert.equal(await sqlState(`UPDATE vehicle_address_imports SET "storageId"='ovh-s3:${IMPORT_ID}', filename='z.csv' WHERE id='bfImp'`), "23514")
  })

  it("mise à jour gardée : ancienne valeur différente → aucune ligne modifiée", async () => {
    const repo = new PrismaBackfillRepository(db)
    assert.equal(await repo.applyRelocation({ category: "documents", id: "bfDoc", oldUrl: "https://res.cloudinary.com/autre", newUrl: "/api/fichiers/x" }), false)
    assert.equal(await repo.applyRelocation({ category: "acquisition", id: "bfAtt", oldPublicId: "autre", newRef: "ovh-s3:x" }), false)
    assert.equal(await repo.applyRelocation({ category: "vehicle-documents", id: "bfVer", storageKey: "autre" }), false)
    assert.equal((await one<{ url: string }>(`SELECT url FROM documents WHERE id='bfDoc'`)).url, URLS.doc)
  })

  it("copie complète puis second passage sans effet", async () => {
    const repo = new PrismaBackfillRepository(db)
    const target = new MemoryObjectStorage()
    const first = await runFileStorageBackfill({ mode: "copy", repo, source: new MapSource(), target: () => target })
    assert.deepEqual(first.failures, [])
    for (const c of BACKFILL_CATEGORIES) assert.equal(first.categories[c]?.remaining, 0, c)

    assert.equal((await one<{ url: string }>(`SELECT url FROM documents WHERE id='bfDoc'`)).url, "/api/fichiers/companies/bfC/documents/bfW/bfDoc.pdf")
    assert.equal((await one<{ signatureUrl: string }>(`SELECT "signatureUrl" FROM signatures WHERE id='bfSig'`)).signatureUrl, "/api/fichiers/companies/bfC/signatures/bfSig.png")
    assert.equal((await one<{ avatarUrl: string }>(`SELECT "avatarUrl" FROM employees WHERE id='bfE'`)).avatarUrl, "/api/fichiers/companies/bfC/avatars/bfE.jpg")
    assert.equal((await one<{ receiptUrl: string }>(`SELECT "receiptUrl" FROM expense_reports WHERE id='bfExp'`)).receiptUrl, "/api/fichiers/companies/bfC/receipts/bfExp.jpg")
    const ref = `ovh-s3:companies/bfC/acquisition/bfMsg/bfAtt/bfAtt-${sha(FILES.att).slice(0, 16)}.pdf`
    const att = await one<{ storagePublicId: string; storageUrl: string; sha256: string }>(`SELECT "storagePublicId","storageUrl",sha256 FROM acquisition_attachments WHERE id='bfAtt'`)
    assert.deepEqual(att, { storagePublicId: ref, storageUrl: ref, sha256: sha(FILES.att) })
    assert.equal((await one<{ storagePublicId: string }>(`SELECT "storagePublicId" FROM documents WHERE id='bfDocBridge'`)).storagePublicId, ref)
    const ver = await one<{ storageProvider: string; storageKey: string }>(`SELECT "storageProvider","storageKey" FROM vehicle_document_versions WHERE id='bfVer'`)
    assert.deepEqual(ver, { storageProvider: "ovh-s3", storageKey: VEH_KEY })
    assert.equal((await one<{ storageId: string }>(`SELECT "storageId" FROM vehicle_address_imports WHERE id='bfImp'`)).storageId, `ovh-s3:${IMPORT_ID}`)
    assert.equal((await one<{ storageId: string }>(`SELECT "storageId" FROM vehicle_address_imports WHERE id='bfImp2'`)).storageId, `ovh-s3:${IMPORT_ID_2}`)
    assert.equal((await one<{ storageId: string }>(`SELECT "storageId" FROM vehicle_address_imports WHERE id='bfImpPending'`)).storageId, "pending/abc")
    assert.equal(target.objects.has(VEH_KEY), true)

    const puts = target.calls.filter(c => c.op === "put").length
    const second = await runFileStorageBackfill({ mode: "copy", repo, source: new MapSource(), target: () => target })
    for (const c of BACKFILL_CATEGORIES) assert.equal(second.categories[c]?.copied, 0, c)
    assert.equal(target.calls.filter(c => c.op === "put").length, puts)
  })

  it("après copie : retour vers Cloudinary et toute autre modification refusés ; validation humaine toujours possible", async () => {
    assert.equal(await sqlState(`UPDATE vehicle_document_versions SET "storageProvider"='cloudinary' WHERE id='bfVer'`), "23514")
    assert.equal(await sqlState(`UPDATE vehicle_document_versions SET "storageKey"='autre' WHERE id='bfVer'`), "23514")
    assert.equal(await sqlState(`DELETE FROM vehicle_document_versions WHERE id='bfVer'`), "23514")
    assert.equal(await sqlState(`UPDATE vehicle_document_versions SET "verifiedAt"=now(), "verifiedById"='bfU', "verifiedByNameSnapshot"='Admin' WHERE id='bfVer'`), "OK")
    assert.equal(await sqlState(`UPDATE vehicle_address_imports SET "storageId"='ovh-s3:ovh-s3:${IMPORT_ID}' WHERE id='bfImp'`), "23514")
    assert.equal(await sqlState(`UPDATE vehicle_address_imports SET "storageId"='${IMPORT_ID}' WHERE id='bfImp'`), "23514")
    assert.equal(await sqlState(`UPDATE vehicle_address_imports SET candidates='[{"a":1}]' WHERE id='bfImp2'`), "23514")
  })
})
