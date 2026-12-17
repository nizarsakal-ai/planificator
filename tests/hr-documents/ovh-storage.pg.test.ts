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
