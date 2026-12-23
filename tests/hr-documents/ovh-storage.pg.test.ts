/**
 * Coffre RH chez OVH : recopie depuis le Drive, bascule, lecture et purge, sur une base PostgreSQL JETABLE migrée.
 * Exécution : sh tests/billing/pg/with-disposable-db.sh hr_ovh npm run test:hrovh:pg
 */
import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import { createHash } from "node:crypto"
import { PrismaClient } from "@prisma/client"
import { MemoryObjectStorage } from "@/lib/storage/memory-object-storage"
import { migrateBatch, migrationState, MIGRATION_BATCH } from "@/lib/hr-documents/ovh-migration"
import { OVH_HR_STORE, OvhPrivateDrive, ovhHrKey } from "@/lib/hr-documents/ovh-drive"
import { PrismaHrRepository } from "@/lib/hr-documents/repository"
import { createDriveResidencePermitEraser } from "@/lib/hr-documents/residence-permit-drive"
import { HrDocumentsService } from "@/lib/hr-documents/service"
import type { PrivateDrive } from "@/lib/hr-documents/drive"

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL requis (base PostgreSQL jetable migrée)")
const db = new PrismaClient()
const pdf = (n: number) => new TextEncoder().encode(`%PDF-1.4\n% document ${n}\n%%EOF\n`)
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex")
const files = new Map<string, Uint8Array>()
/** Drive factice : rend les octets enregistrés ; un fichier inconnu échoue. */
const fakeDrive: PrivateDrive = {
  allocate: async () => "x", checkPrivate: async () => {}, createRoot: async () => {}, put: async () => {},
  read: async (id) => { const b = files.get(id); if (!b) throw new Error("absent"); return b },
}
const run = async (storage: MemoryObjectStorage) => {
  let after: string | undefined, failed = 0
  for (let i = 0; i < 20; i++) {
    const r = await migrateBatch(db, { companyId: "co", actorId: "u_co", after, failedSoFar: failed, google: async () => fakeDrive, storage })
    failed += r.failed
    if (!r.next) return { ...r, failed }
    after = r.next
  }
  throw new Error("trop de lots")
}

before(async () => {
  await db.company.create({ data: { id: "co", name: "co", slug: "co" } })
  await db.user.create({ data: { id: "u_co", email: "co@essai.test", password: "x", role: "ADMIN", companyId: "co" } })
  await db.employee.create({ data: { id: "e_co", userId: "u_co", companyId: "co", firstName: "A", lastName: "B", role: "EMPLOYEE" } })
  await db.hrDocumentStore.create({ data: { companyId: "co", rootId: "root1", connectionGeneration: "gen-google", accountEmail: "compte@gmail.test" } })
  for (let n = 1; n <= MIGRATION_BATCH + 2; n++) {
    const bytes = pdf(n); files.set(`drv${n}`, bytes)
    await db.hrDocument.create({ data: { id: `doc${String(n).padStart(2, "0")}`, companyId: "co", employeeId: "e_co", category: "RESIDENCE_PERMIT", period: "2026-10",
      title: `d${n}`, status: n === 2 ? "READY" : "PUBLISHED", sha256: sha(bytes), size: bytes.length, driveFileId: `drv${n}`, rootId: "root1",
      uploadedById: "u_co", uploadKey: `k${n}`, uploadIntent: "i" } })
  }
  // Envoi interrompu : rien à recopier, ne bloque pas la bascule.
  await db.hrDocument.create({ data: { id: "doc99", companyId: "co", employeeId: "e_co", category: "OTHER", period: "2026-10", title: "x", status: "UPLOADING",
    sha256: "0".repeat(64), size: 1, driveFileId: "drv99", rootId: "root1", uploadedById: "u_co", uploadKey: "k99", uploadIntent: "i" } })
})
after(() => db.$disconnect())

describe("coffre RH : Google Drive → OVH", () => {
  it("un fichier altéré sur le Drive : recopie incomplète, aucune bascule", async () => {
    const storage = new MemoryObjectStorage()
    files.set("drv3", pdf(333))
    const r = await run(storage)
    assert.equal(r.failed, 1)
    assert.equal(r.switched, false)
    assert.equal((await migrationState(db, "co")).mode, "GOOGLE")
    files.set("drv3", pdf(3))
  })
  it("tout recopié et vérifié : bascule chez OVH, mêmes identifiants, lignes de documents inchangées", async () => {
    const storage = new MemoryObjectStorage()
    const r = await run(storage)
    assert.equal(r.failed, 0)
    assert.equal(r.switched, true)
    assert.deepEqual(await migrationState(db, "co"), { mode: "OVH", total: MIGRATION_BATCH + 2 })
    const store = await db.hrDocumentStore.findUniqueOrThrow({ where: { companyId: "co" } })
    assert.equal(store.accountEmail, OVH_HR_STORE)
    assert.equal(store.rootId, "root1")
    const drive = new OvhPrivateDrive(storage)
    assert.deepEqual(await drive.read("drv4"), pdf(4))
    assert.equal(await storage.head(ovhHrKey("drv99")), null)
    assert.equal((await db.hrDocument.findUniqueOrThrow({ where: { id: "doc04" } })).driveFileId, "drv4")
    assert.equal(await db.hrDocumentStoreEvent.count({ where: { action: "MIGRATED_TO_OVH" } }), 1)
    // Après bascule : la connexion est OVH, sans compte Google ; un nouveau lot ne fait rien.
    const connection = await new PrismaHrRepository(db).run({ userId: "u_co", companyId: "co" }, (tx) => tx.connection("co"))
    assert.deepEqual(connection, { generation: OVH_HR_STORE, accountEmail: OVH_HR_STORE })
    assert.equal((await migrateBatch(db, { companyId: "co", actorId: "u_co", failedSoFar: 0, google: async () => { throw new Error("jamais") }, storage })).mode, "OVH")
    // Purge RGPD d'un titre de séjour : l'objet OVH est effacé, une seconde fois il est « ABSENT ».
    const erase = createDriveResidencePermitEraser(db, undefined, undefined, () => storage)
    assert.equal(await erase("co", "root1", "drv5"), "DELETED")
    assert.equal(await erase("co", "root1", "drv5"), "ABSENT")
  })
  it("écriture OVH : jamais d'écrasement d'un objet différent", async () => {
    const storage = new MemoryObjectStorage()
    const drive = new OvhPrivateDrive(storage)
    const id = await drive.allocate()
    await drive.put(id, "root1", pdf(1))
    await drive.put(id, "root1", pdf(1))
    await assert.rejects(drive.put(id, "root1", pdf(12345)))
    await assert.rejects(drive.read("ovh_absent"))
  })
})

describe("suppression d'un document RH jamais publié", () => {
  const who = { userId: "u_co", companyId: "co" }
  const grants = (capabilities: string[]) => () => JSON.stringify([{ ...who, capabilities }])
  const setup = (storage: MemoryObjectStorage, capabilities = ["IMPORT", "PUBLISH", "READ", "CONFIGURE"]) =>
    new HrDocumentsService(new PrismaHrRepository(db, grants(capabilities)), async () => ({ drive: new OvhPrivateDrive(storage), generation: OVH_HR_STORE, accountEmail: OVH_HR_STORE }))
  const make = async (storage: MemoryObjectStorage, id: string, over: object = {}) => {
    const bytes = new TextEncoder().encode(`%PDF-1.4\n% ${id}\n%%EOF\n`)
    await storage.put(ovhHrKey(`file_${id}`), bytes, { contentType: "application/pdf" })
    return db.hrDocument.create({ data: { id, companyId: "co", employeeId: "e_co", category: "QUALIFICATION", period: "2026-12", title: id, status: "REVIEWED", version: 3,
      sha256: sha(bytes), size: bytes.length, driveFileId: `file_${id}`, rootId: "root1", uploadedById: "u_co", uploadKey: id, uploadIntent: "i", ...over } })
  }
  it("efface le fichier, la fiche, l'échéance et l'historique ; garde le message et une trace sans titre", async () => {
    const storage = new MemoryObjectStorage(), service = setup(storage)
    await make(storage, "suppr1"); await make(storage, "voisin1")
    const line = await db.employeeDeadline.create({ data: { companyId: "co", employeeId: "e_co", label: "CACES", dueDate: new Date("2029-01-22"), documentId: "suppr1", createdById: "u_co" } })
    await db.hrDocumentEvent.create({ data: { id: "ev1", companyId: "co", documentId: "suppr1", actorId: "u_co", action: "REVIEWED", version: 3 } })
    await db.hrMessage.create({ data: { id: "m1", companyId: "co", employeeId: "e_co", authorId: "u_co", authorSide: "EMPLOYEE", kind: "MESSAGE", body: "Mon caces", documentId: "suppr1", createKey: "m1" } })
    await assert.rejects(service.remove(who, "suppr1", 2), /CONFLICT/)
    await assert.rejects(setup(storage, ["IMPORT", "READ"]).remove(who, "suppr1", 3), /FORBIDDEN/)
    assert.deepEqual(await service.remove(who, "suppr1", 3), { deleted: true })
    assert.equal(await db.hrDocument.count({ where: { id: "suppr1" } }), 0)
    assert.equal(await storage.head(ovhHrKey("file_suppr1")), null)
    assert.equal(await db.employeeDeadline.count({ where: { id: line.id } }), 0)
    assert.equal((await db.hrMessage.findUniqueOrThrow({ where: { id: "m1" } })).documentId, null)
    assert.equal(await db.hrDocumentStoreEvent.count({ where: { action: "DOCUMENT_DELETED", generation: "suppr1" } }), 1)
    assert.ok(await storage.head(ovhHrKey("file_voisin1")))
    await assert.rejects(service.remove(who, "suppr1", 3), /NOT_FOUND/)
  })
  it("refuse un document publié, ou qui l'a été", async () => {
    const storage = new MemoryObjectStorage(), service = setup(storage)
    await make(storage, "publie1", { status: "PUBLISHED", publishedAt: new Date() })
    await make(storage, "bloque1", { status: "BLOCKED", publishedAt: new Date() })
    await assert.rejects(service.remove(who, "publie1", 3), /PUBLISHED_LOCKED/)
    await assert.rejects(service.remove(who, "bloque1", 3), /PUBLISHED_LOCKED/)
    assert.ok(await storage.head(ovhHrKey("file_publie1")))
  })
  it("stockage en panne : la fiche reste « à terminer », ne peut plus être publiée, et la relance aboutit", async () => {
    const storage = new MemoryObjectStorage(), service = setup(storage)
    await make(storage, "panne1")
    const real = storage.delete.bind(storage)
    storage.delete = async () => { throw new Error("panne") }
    await assert.rejects(service.remove(who, "panne1", 3))
    const stuck = await db.hrDocument.findUniqueOrThrow({ where: { id: "panne1" } })
    assert.equal(stuck.status, "DELETING")
    await assert.rejects(service.publish(who, "panne1", stuck.version, "k"), /CONFLICT/)
    storage.delete = real
    assert.deepEqual(await service.remove(who, "panne1", stuck.version), { deleted: true })
  })
  it("fichiers sans fiche : effacés ; tout est refusé si l'un sert encore", async () => {
    const storage = new MemoryObjectStorage(), service = setup(storage)
    await make(storage, "utile1"); await storage.put(ovhHrKey("orphelin1"), pdf(1), { contentType: "application/pdf" })
    await assert.rejects(service.eraseOrphans(who, ["orphelin1", "file_utile1"]), /CONFLICT/)
    assert.ok(await storage.head(ovhHrKey("orphelin1")))
    await assert.rejects(setup(storage, ["PUBLISH", "READ"]).eraseOrphans(who, ["orphelin1"]), /FORBIDDEN/)
    assert.deepEqual(await service.eraseOrphans(who, ["orphelin1", "orphelin1"]), { erased: 1 })
    assert.equal(await storage.head(ovhHrKey("orphelin1")), null)
  })
})
