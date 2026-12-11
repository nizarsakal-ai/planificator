/**
 * Heures RH, lot 13 sur une base PostgreSQL JETABLE, jeu SYNTHÉTIQUE : publier et copier une semaine pour un seul
 * service ; lecture du document signé (société, salarié, statut, empreinte).
 * Exécution : TEST_PG_ADMIN_URL=postgresql://postgres@127.0.0.1:5432/postgres \
 *   sh tests/billing/pg/with-disposable-db.sh hr_lot13 npm run test:hr-lot13:pg
 */
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { after, before, describe, it } from "node:test"
import { PrismaClient } from "@prisma/client"
import { copyWeek, publishWeek } from "@/lib/hr-hours/hr-hours.service"
import { signatureContent } from "@/lib/hr-hours/staff.core"
import { getSignedDocument } from "@/lib/hr-hours/staff.service"

const db = new PrismaClient()
const A = { companyId: "coA", userId: "uA" }
const statusOf = async () => Object.fromEntries((await db.workShift.findMany({ where: { companyId: "coA" }, select: { id: true, status: true } })).map((s) => [s.id, s.status]))
const hash = (d: { kind: string; title: string; terms: string; body: string }) => createHash("sha256").update(signatureContent(d)).digest("hex")

before(async () => {
  for (const sqlText of [
    `INSERT INTO companies(id,name,slug,"updatedAt") VALUES ('coA','Société A','a',now()),('coB','Société B','b',now())`,
    `INSERT INTO users(id,email,password,role,"companyId","updatedAt") VALUES ('uA','a@x.test','x','ADMIN','coA',now()),('uL','l@x.test','x','EMPLOYEE','coA',now()),('uZ','z@x.test','x','EMPLOYEE','coA',now()),('uB','b@x.test','x','ADMIN','coB',now())`,
    `INSERT INTO employees(id,"userId","companyId","firstName","lastName",role,active,"createdAt","updatedAt") VALUES
      ('eL','uL','coA','Léo','Petit','EMPLOYEE',true,now(),now()),('eZ','uZ','coA','Zoé','Roux','EMPLOYEE',true,now(),now()),('eB','uB','coB','Bob','Durand','ADMIN',true,now(),now())`,
    `INSERT INTO hr_departments(id,"companyId",name,"createdById","updatedAt") VALUES ('depA','coA','Atelier','uA',now()),('depB','coB','Bureau','uB',now())`,
    `INSERT INTO employee_departments("employeeId","companyId","departmentId","assignedById") VALUES ('eL','coA','depA','uA')`,
    `INSERT INTO employee_contracts(id,"companyId","employeeId",type,"startDate","endDate","weeklyMinutes","createdById","updatedAt") VALUES ('cL','coA','eL','CDI','2026-01-01',NULL,2100,'uA',now()),('cZ','coA','eZ','CDI','2026-01-01',NULL,2100,'uA',now())`,
    // Semaine du lundi 2 novembre 2026, tout en brouillon.
    `INSERT INTO work_shifts(id,"companyId","employeeId","startAt","endAt","breakMinutes","createdById","updatedAt") VALUES
      ('sL1','coA','eL','2026-11-03T08:00:00Z','2026-11-03T16:00:00Z',0,'uA',now()),('sL2','coA','eL','2026-11-04T08:00:00Z','2026-11-04T16:00:00Z',0,'uA',now()),
      ('sZ1','coA','eZ','2026-11-03T08:00:00Z','2026-11-03T15:00:00Z',0,'uA',now())`,
  ]) await db.$executeRawUnsafe(sqlText)
  const doc = (id: string, employeeId: string, contractId: string, status: "SIGNED" | "PENDING" | "DECLINED", contentHash?: string) => {
    const d = { kind: "CONTRACT" as const, title: `Contrat ${id}`, terms: "CDI, 35 h par semaine", body: "Article 1\nArticle 2" }
    return db.employeeContractSignature.create({ data: { id, companyId: "coA", contractId, employeeId, ...d, contentHash: contentHash ?? hash(d), status, requestedById: "uA", requestedAt: new Date("2026-11-01T09:00:00Z"), respondedAt: status === "PENDING" ? null : new Date("2026-11-02T10:00:00Z"), signerUserId: status === "SIGNED" ? (employeeId === "eL" ? "uL" : "uZ") : null, signerName: status === "SIGNED" ? "Signataire Test" : null } })
  }
  await doc("sigL", "eL", "cL", "SIGNED"); await doc("sigZ", "eZ", "cZ", "SIGNED"); await doc("sigP", "eL", "cL", "PENDING"); await doc("sigD", "eZ", "cZ", "DECLINED"); await doc("sigX", "eZ", "cZ", "SIGNED", "0".repeat(64))
})
after(async () => { await db.$disconnect() })

describe("copier puis publier pour un seul service", () => {
  it("service d'une autre société ou inconnu : rien à copier, rien à publier, rien ne change", async () => {
    for (const departmentId of ["depB", "inconnu"]) {
      assert.equal((await copyWeek(db, A, "2026-11-02", "2026-11-09", { departmentId })).ok, false)
      assert.equal((await publishWeek(db, A, "2026-11-02", { departmentId })).ok, false)
    }
    assert.equal(await db.workShift.count({ where: { companyId: "coA" } }), 3)
    assert.deepEqual(await statusOf(), { sL1: "DRAFT", sL2: "DRAFT", sZ1: "DRAFT" })
  })
  it("copie du service : seuls ses créneaux arrivent dans la semaine suivante", async () => {
    const r = await copyWeek(db, A, "2026-11-02", "2026-11-09", { departmentId: "depA" })
    assert.deepEqual(r, { ok: true, value: { created: 2, skipped: 0, monday: "2026-11-09" } })
    const copied = await db.workShift.findMany({ where: { companyId: "coA", startAt: { gte: new Date("2026-11-09T00:00:00Z") } }, select: { employeeId: true, status: true } })
    assert.deepEqual(copied, [{ employeeId: "eL", status: "DRAFT" }, { employeeId: "eL", status: "DRAFT" }])
  })
  it("publication du service : les brouillons des autres salariés restent en brouillon", async () => {
    const r = await publishWeek(db, A, "2026-11-02", { departmentId: "depA" })
    assert.equal(r.ok && r.value.count, 2)
    assert.deepEqual(await statusOf().then((s) => [s.sL1, s.sL2, s.sZ1]), ["PUBLISHED", "PUBLISHED", "DRAFT"])
  })
  it("sans service : comme avant, toute la semaine", async () => {
    const r = await publishWeek(db, A, "2026-11-02")
    assert.equal(r.ok && r.value.count, 1)
    assert.equal((await statusOf()).sZ1, "PUBLISHED")
  })
})

describe("document signé pour le PDF", () => {
  it("responsable : tout document signé de sa société, avec le contenu figé", async () => {
    const d = await getSignedDocument(db, { companyId: "coA" }, "sigL")
    assert.deepEqual([d?.title, d?.terms, d?.body, d?.signerName, d?.employeeName, d?.companyName, d?.contentHash.length], ["Contrat sigL", "CDI, 35 h par semaine", "Article 1\nArticle 2", "Signataire Test", "Léo Petit", "Société A", 64])
    assert.ok(await getSignedDocument(db, { companyId: "coA" }, "sigZ"))
  })
  it("salarié : ses documents seulement", async () => {
    assert.ok(await getSignedDocument(db, { companyId: "coA", employeeId: "eL" }, "sigL"))
    assert.equal(await getSignedDocument(db, { companyId: "coA", employeeId: "eL" }, "sigZ"), null)
  })
  it("autre société, en attente, refusé, inconnu : rien", async () => {
    assert.equal(await getSignedDocument(db, { companyId: "coB" }, "sigL"), null)
    for (const id of ["sigP", "sigD", "inconnu"]) assert.equal(await getSignedDocument(db, { companyId: "coA" }, id), null, id)
  })
  it("empreinte qui ne correspond plus au contenu : aucun document", async () => {
    assert.equal(await getSignedDocument(db, { companyId: "coA" }, "sigX"), null)
    await db.employeeContractSignature.update({ where: { id: "sigZ" }, data: { body: "Article 1 modifié" } })
    assert.equal(await getSignedDocument(db, { companyId: "coA" }, "sigZ"), null)
  })
})
