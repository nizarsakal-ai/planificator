/**
 * Dossier salarié : date de fin d'une pièce et échéance liée, sur une base PostgreSQL JETABLE migrée.
 * Exécution : sh tests/billing/pg/with-disposable-db.sh hr_dossier npm run test:hr-dossier:pg
 */
import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import { PrismaClient } from "@prisma/client"
import { setDocumentExpiry, loadDossiers } from "@/lib/hr-documents/dossier.service"

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL requis (base PostgreSQL jetable migrée)")
const db = new PrismaClient()
const doc = (id: string, companyId: string, category: string) => db.hrDocument.create({ data: {
  id, companyId, employeeId: `e_${companyId}`, category, period: "2026-10", title: id, status: "PUBLISHED", sha256: id.padEnd(64, "0"),
  size: 1, driveFileId: `drv_${id}`, rootId: "root", uploadedById: `u_${companyId}`, uploadKey: id, uploadIntent: "i" } })
const set = (companyId: string, documentId: string, expiresAt: string | null) => setDocumentExpiry(db, { companyId, actorUserId: `u_${companyId}`, documentId, expiresAt })

before(async () => {
  for (const id of ["co", "autre"]) {
    await db.company.create({ data: { id, name: id, slug: id } })
    await db.user.create({ data: { id: `u_${id}`, email: `${id}@essai.test`, password: "x", role: "ADMIN", companyId: id } })
    await db.employee.create({ data: { id: `e_${id}`, userId: `u_${id}`, companyId: id, firstName: "A", lastName: "B", role: "EMPLOYEE", jobTitle: "Monteur" } })
  }
  await doc("visite", "co", "MEDICAL_VISIT")
  await doc("rib", "co", "BANK_DETAILS")
  await doc("ailleurs", "autre", "MEDICAL_VISIT")
})
after(() => db.$disconnect())

describe("fin de validité d'une pièce", () => {
  it("crée puis déplace l'échéance liée, sans doublon", async () => {
    assert.deepEqual(await set("co", "visite", "2027-01-10"), { ok: true, employeeId: "e_co" })
    assert.deepEqual(await set("co", "visite", "2028-01-10"), { ok: true, employeeId: "e_co" })
    const rows = await db.employeeDeadline.findMany({ where: { documentId: "visite" } })
    assert.equal(rows.length, 1)
    assert.equal(rows[0].dueDate.toISOString().slice(0, 10), "2028-01-10")
    assert.equal(rows[0].label, "Visite médicale")
    const dossier = (await loadDossiers(db, "co", [{ id: "e_co", jobTitle: "Monteur" }], "2026-12-17")).get("e_co")!
    assert.equal(dossier.pieces.find((p) => p.key === "MEDICAL_VISIT")?.status, "OK")
    assert.equal(dossier.received, 2)
  })
  it("date effacée : échéance et rappels retirés", async () => {
    const d = await db.employeeDeadline.findFirstOrThrow({ where: { documentId: "visite" } })
    await db.employeeDeadlineReminder.create({ data: { companyId: "co", deadlineId: d.id, dueDate: d.dueDate, thresholdDays: 30, recipientUserId: "u_co" } })
    assert.equal((await set("co", "visite", null)).ok, true)
    assert.equal(await db.employeeDeadline.count({ where: { documentId: "visite" } }), 0)
    assert.equal((await db.hrDocument.findUniqueOrThrow({ where: { id: "visite" } })).expiresAt, null)
  })
  it("refuse une pièce sans date de fin et celle d'une autre société", async () => {
    assert.equal((await set("co", "rib", "2027-01-10")).ok, false)
    assert.equal((await set("co", "ailleurs", "2027-01-10")).ok, false)
    assert.equal((await db.hrDocument.findUniqueOrThrow({ where: { id: "ailleurs" } })).expiresAt, null)
  })
})
