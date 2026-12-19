/**
 * Contrat signé par les deux parties rangé dans le dossier (coffre OVH), sur une base PostgreSQL JETABLE migrée.
 * Exécution : sh tests/billing/pg/with-disposable-db.sh hr_archive npm run test:hrarchive:pg
 */
import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import { PrismaClient } from "@prisma/client"
import { MemoryObjectStorage } from "@/lib/storage/memory-object-storage"
import { archiveSignedContracts } from "@/lib/hr-documents/signed-contract-archive"
import { OVH_HR_STORE, OvhPrivateDrive } from "@/lib/hr-documents/ovh-drive"
import type { SignedDocument } from "@/lib/hr-hours/staff.service"

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL requis (base PostgreSQL jetable migrée)")
const db = new PrismaClient()
const pdf = new TextEncoder().encode("%PDF-1.4\n% contrat\n%%EOF\n")
const load = async (_c: string, id: string) => (id === "illisible" ? null : ({ id } as unknown as SignedDocument))

before(async () => {
  for (const id of ["co", "drive"]) {
    await db.company.create({ data: { id, name: id, slug: id } })
    await db.user.create({ data: { id: `u_${id}`, email: `${id}@essai.test`, password: "x", role: "ADMIN", companyId: id } })
    await db.employee.create({ data: { id: `e_${id}`, userId: `u_${id}`, companyId: id, firstName: "A", lastName: "B", role: "EMPLOYEE" } })
    await db.employeeContract.create({ data: { id: `c_${id}`, companyId: id, employeeId: `e_${id}`, type: "CDI", startDate: new Date("2026-10-01"), weeklyMinutes: 2100, createdById: `u_${id}` } })
  }
  await db.hrDocumentStore.create({ data: { companyId: "co", rootId: "root-co", connectionGeneration: OVH_HR_STORE, accountEmail: OVH_HR_STORE } })
  await db.hrDocumentStore.create({ data: { companyId: "drive", rootId: "root-drive", connectionGeneration: "g", accountEmail: "x@gmail.test" } })
  const sig = (id: string, companyId: string, over: object = {}) => db.employeeContractSignature.create({ data: {
    id, companyId, contractId: `c_${companyId}`, employeeId: `e_${companyId}`, kind: "CONTRACT", title: "Contrat", terms: "t", contentHash: "h",
    status: "SIGNED", requestedById: `u_${companyId}`, respondedAt: new Date("2026-12-10T10:00:00Z"), signerName: "A B", signerUserId: `u_${companyId}`,
    employerSignedAt: new Date("2026-12-11T10:00:00Z"), ...over } })
  await sig("ok", "co")
  await sig("avenant", "co", { kind: "AMENDMENT" })
  await sig("sans-employeur", "co", { employerSignedAt: null })
  await sig("illisible", "co")
  await sig("autre", "drive")
})
after(() => db.$disconnect())

describe("contrat signé → dossier du salarié", () => {
  it("range chez OVH, publié, une seule fois ; ignore le coffre Google et les signatures incomplètes", async () => {
    const storage = new MemoryObjectStorage()
    const first = await archiveSignedContracts(db, { storage, load, render: async () => pdf })
    assert.deepEqual(first, { archived: 2, skipped: 1 })
    const docs = await db.hrDocument.findMany({ orderBy: { category: "asc" } })
    assert.deepEqual(docs.map((d) => [d.category, d.status, d.uploadKey, d.period, d.title]), [
      ["AMENDMENT", "PUBLISHED", "signature:avenant", "2026-12", "Avenant signé le 11/12/2026"],
      ["CONTRACT", "PUBLISHED", "signature:ok", "2026-12", "Contrat signé le 11/12/2026"],
    ])
    assert.deepEqual(await new OvhPrivateDrive(storage).read(docs[1].driveFileId), pdf)
    assert.deepEqual(await archiveSignedContracts(db, { storage, load, render: async () => pdf }), { archived: 0, skipped: 1 })
    assert.equal(await db.hrDocument.count(), 2)
  })
})
