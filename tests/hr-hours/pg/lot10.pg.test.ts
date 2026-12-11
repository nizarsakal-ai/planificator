/**
 * Heures RH, lot 10 sur une base PostgreSQL JETABLE, jeu SYNTHÉTIQUE : signature du contrat demandée, signée, refusée,
 * retirée ; contrat modifié après la demande ; contrat signé non supprimable ; services ; isolation entre sociétés.
 * Exécution : TEST_PG_ADMIN_URL=postgresql://postgres@127.0.0.1:5432/postgres \
 *   sh tests/billing/pg/with-disposable-db.sh hr_lot10 npm run test:hr-lot10:pg
 */
import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import { PrismaClient } from "@prisma/client"
import * as hours from "@/lib/hr-hours/hr-hours.service"
import { STAFF_ERRORS, contractTerms } from "@/lib/hr-hours/staff.core"
import * as svc from "@/lib/hr-hours/staff.service"

const db = new PrismaClient()
const ADMIN = { companyId: "coA", userId: "uA" }
const ADMIN_B = { companyId: "coB", userId: "uB" }
const LEO = { companyId: "coA", userId: "uL", employeeId: "eL" }
const ZOE = { companyId: "coA", userId: "uZ", employeeId: "eZ" }
const BOB = { companyId: "coB", userId: "uB", employeeId: "eB" }
const NOW = new Date("2026-12-08T09:00:00Z")
const ok = <T>(r: { ok: true; value: T } | { ok: false; error: string }): T => { assert.ok(r.ok, r.ok ? "" : r.error); return (r as { ok: true; value: T }).value }
const refused = (r: { ok: boolean; error?: string }, error: string) => assert.deepEqual(r, { ok: false, error })
const TERMS = { type: "CDI", startDate: "2026-02-02", endDate: "", weeklyHours: "35", hourlyRate: "12,50", monthlyBase: "" }
let first = "", second = ""

before(async () => {
  for (const sqlText of [
    `INSERT INTO companies(id,name,slug,"updatedAt") VALUES ('coA','A','a',now()),('coB','B','b',now())`,
    `INSERT INTO users(id,email,password,"updatedAt") VALUES ('uA','a@x.test','x',now()),('uL','l@x.test','x',now()),('uZ','z@x.test','x',now()),('uO','o@x.test','x',now()),('uB','b@x.test','x',now())`,
    `INSERT INTO employees(id,"userId","companyId","firstName","lastName",role,active,"createdAt","updatedAt") VALUES
      ('eA','uA','coA','Ana','Martin','ADMIN',true,now(),now()),
      ('eL','uL','coA','Léo','Petit','EMPLOYEE',true,now(),now()),
      ('eZ','uZ','coA','Zoé','Roux','EMPLOYEE',true,now(),now()),
      ('eO','uO','coA','Old','Parti','EMPLOYEE',false,now(),now()),
      ('eB','uB','coB','Bob','Durand','ADMIN',true,now(),now())`,
    `INSERT INTO employee_contracts(id,"companyId","employeeId",type,"startDate","endDate","weeklyMinutes","hourlyRateCents","createdById","updatedAt") VALUES
      ('cL','coA','eL','CDI','2026-02-02',NULL,2100,1250,'uA',now()),
      ('cZ','coA','eZ','CDI','2026-06-01',NULL,2100,NULL,'uA',now()),
      ('cO','coA','eO','CDD','2025-09-01','2026-08-31',2100,NULL,'uA',now()),
      ('cB','coB','eB','CDI','2024-01-01',NULL,2100,NULL,'uB',now())`,
  ]) await db.$executeRawUnsafe(sqlText)
})
after(async () => { await db.$disconnect() })

describe("demande de signature", () => {
  it("le responsable fige les termes et le texte ; le salarié est prévenu, sans nom ni salaire", async () => {
    first = ok(await svc.requestSignature(db, ADMIN, "cL", { kind: "CONTRACT", title: "", body: "Article 1 : durée du travail." })).id
    const row = await db.employeeContractSignature.findUniqueOrThrow({ where: { id: first } })
    assert.deepEqual([row.companyId, row.contractId, row.employeeId, row.kind, row.title, row.body, row.status, row.requestedById, row.respondedAt, row.signerUserId], ["coA", "cL", "eL", "CONTRACT", "Contrat de travail", "Article 1 : durée du travail.", "PENDING", "uA", null, null])
    assert.equal(row.terms, "CDI à partir du 2 février 2026, sans date de fin · 35 h par semaine · 12,50 € brut de l'heure")
    assert.match(row.contentHash, /^[0-9a-f]{64}$/)
    const notes = await db.notification.findMany({ where: { companyId: "coA" }, select: { userId: true, title: true, message: true, link: true } })
    assert.deepEqual(notes.map((n) => [n.userId, n.title, n.link]), [["uL", "Document à signer", "/mon-contrat"]])
    assert.doesNotMatch(notes[0].message, /Léo|Petit|12,50|Article/)
    const log = await db.historyLog.findMany({ where: { entityType: "EmployeeContractSignature", entityId: first }, select: { actorId: true, action: true, detail: true, companyId: true } })
    assert.deepEqual(log, [{ actorId: "uA", action: "CREATED", detail: "Signature du contrat demandée au salarié.", companyId: "coA" }])
  })
  it("une seule demande en attente par contrat ; contrat d'une autre société, fiche inactive, saisie invalide : refusés", async () => {
    const before = await db.employeeContractSignature.count()
    refused(await svc.requestSignature(db, ADMIN, "cL", { kind: "AMENDMENT", title: "", body: "" }), STAFF_ERRORS.pending)
    refused(await svc.requestSignature(db, ADMIN, "cB", { kind: "CONTRACT", title: "", body: "" }), STAFF_ERRORS.contract)
    refused(await svc.requestSignature(db, ADMIN_B, "cL", { kind: "CONTRACT", title: "", body: "" }), STAFF_ERRORS.contract)
    refused(await svc.requestSignature(db, ADMIN, "cO", { kind: "CONTRACT", title: "", body: "" }), STAFF_ERRORS.employee)
    refused(await svc.requestSignature(db, ADMIN, "cZ", { kind: "X", title: "", body: "" }), STAFF_ERRORS.kind)
    refused(await svc.requestSignature(db, ADMIN, "inconnu", { kind: "CONTRACT", title: "", body: "" }), STAFF_ERRORS.contract)
    assert.equal(await db.employeeContractSignature.count(), before)
    await assert.rejects(db.$executeRawUnsafe(`INSERT INTO employee_contract_signatures(id,"companyId","contractId","employeeId",kind,title,terms,"contentHash","requestedById") VALUES ('dup','coA','cL','eL','CONTRACT','t','t','h','uA')`))
  })
  it("deux demandes simultanées pour le même contrat : une seule passe", async () => {
    const results = await Promise.all([1, 2, 3].map(() => svc.requestSignature(db, ADMIN, "cZ", { kind: "CONTRACT", title: "", body: "" })))
    assert.equal(results.filter((r) => r.ok).length, 1)
    assert.equal(await db.employeeContractSignature.count({ where: { contractId: "cZ", status: "PENDING" } }), 1)
  })
})

describe("réponse du salarié", () => {
  it("le salarié ne voit que ses contrats et ses demandes", async () => {
    const leo = await svc.getMyContractView(db, LEO)
    assert.deepEqual([leo.contracts.map((c) => c.id), leo.signatures.map((s) => s.id)], [["cL"], [first]])
    const bob = await svc.getMyContractView(db, BOB)
    assert.deepEqual([bob.contracts.map((c) => c.id), bob.signatures.length], [["cB"], 0])
  })
  it("sans accord, mauvais nom, demande d'un autre ou d'une autre société : refusés sans écriture", async () => {
    refused(await svc.signMine(db, LEO, first, { name: "Léo Petit", accept: false }, NOW), STAFF_ERRORS.accept)
    refused(await svc.signMine(db, LEO, first, { name: "Zoé Roux", accept: true }, NOW), STAFF_ERRORS.name)
    refused(await svc.signMine(db, LEO, first, { name: "", accept: true }, NOW), STAFF_ERRORS.name)
    refused(await svc.signMine(db, ZOE, first, { name: "Zoé Roux", accept: true }, NOW), STAFF_ERRORS.request)
    refused(await svc.signMine(db, BOB, first, { name: "Bob Durand", accept: true }, NOW), STAFF_ERRORS.request)
    refused(await svc.declineMine(db, ZOE, first, "", NOW), STAFF_ERRORS.request)
    assert.equal((await db.employeeContractSignature.findUniqueOrThrow({ where: { id: first } })).status, "PENDING")
  })
  it("contrat modifié après la demande : la signature est refusée tant que la demande n'est pas refaite", async () => {
    ok(await hours.updateContract(db, ADMIN, "cL", { ...TERMS, weeklyHours: "39" }))
    refused(await svc.signMine(db, LEO, first, { name: "Léo Petit", accept: true }, NOW), STAFF_ERRORS.changed)
    ok(await hours.updateContract(db, ADMIN, "cL", TERMS))
  })
  it("signature : date, compte et nom retapé enregistrés ; le responsable est prévenu ; une seconde réponse est refusée", async () => {
    ok(await svc.signMine(db, LEO, first, { name: "  petit   léo ", accept: true }, NOW))
    const row = await db.employeeContractSignature.findUniqueOrThrow({ where: { id: first } })
    assert.deepEqual([row.status, row.signerUserId, row.signerName, row.respondedAt?.toISOString(), row.declineReason], ["SIGNED", "uL", "petit léo", NOW.toISOString(), null])
    const note = await db.notification.findMany({ where: { userId: "uA" }, select: { title: true, message: true, link: true } })
    assert.deepEqual(note.map((n) => [n.title, n.link]), [["Document signé", "/planning-horaire/signatures"]])
    assert.doesNotMatch(note[0].message, /Léo|Petit/)
    refused(await svc.signMine(db, LEO, first, { name: "Léo Petit", accept: true }, NOW), STAFF_ERRORS.notPending)
    refused(await svc.declineMine(db, LEO, first, "", NOW), STAFF_ERRORS.notPending)
    refused(await svc.withdrawSignature(db, ADMIN, first), STAFF_ERRORS.notPending)
    const log = await db.historyLog.findMany({ where: { entityType: "EmployeeContractSignature", entityId: first, action: "UPDATED" }, select: { actorId: true, detail: true } })
    assert.deepEqual(log, [{ actorId: "uL", detail: "Document signé par le salarié." }])
  })
  it("avenant après signature : nouvelle demande possible ; le salarié la refuse avec un motif", async () => {
    ok(await hours.updateContract(db, ADMIN, "cL", { ...TERMS, weeklyHours: "39" }))
    second = ok(await svc.requestSignature(db, ADMIN, "cL", { kind: "AMENDMENT", title: "Passage à 39 h", body: "" })).id
    const contract = await db.employeeContract.findUniqueOrThrow({ where: { id: "cL" } })
    const row = await db.employeeContractSignature.findUniqueOrThrow({ where: { id: second } })
    assert.equal(row.terms, contractTerms(contract as never))
    assert.match(row.terms, /39 h par semaine/)
    refused(await svc.declineMine(db, LEO, second, "x".repeat(301), NOW), STAFF_ERRORS.reason)
    ok(await svc.declineMine(db, LEO, second, " Je préfère  35 h ", NOW))
    const after = await db.employeeContractSignature.findUniqueOrThrow({ where: { id: second } })
    assert.deepEqual([after.status, after.declineReason, after.signerUserId, after.signerName], ["DECLINED", "Je préfère 35 h", null, null])
    assert.equal((await db.notification.findMany({ where: { userId: "uA", title: "Signature refusée" } })).length, 1)
  })
  it("la base refuse une signature sans signataire et une demande en attente déjà datée", async () => {
    await assert.rejects(db.$executeRawUnsafe(`UPDATE employee_contract_signatures SET status = 'SIGNED' WHERE id = '${second}'`))
    const z = await db.employeeContractSignature.findFirstOrThrow({ where: { contractId: "cZ", status: "PENDING" } })
    await assert.rejects(db.$executeRawUnsafe(`UPDATE employee_contract_signatures SET "respondedAt" = now() WHERE id = '${z.id}'`))
  })
})

describe("retrait et suppression", () => {
  it("le responsable retire une demande en attente ; pas celle d'une autre société", async () => {
    const z = await db.employeeContractSignature.findFirstOrThrow({ where: { contractId: "cZ", status: "PENDING" } })
    refused(await svc.withdrawSignature(db, ADMIN_B, z.id), STAFF_ERRORS.request)
    ok(await svc.withdrawSignature(db, ADMIN, z.id))
    assert.equal((await db.employeeContractSignature.findUniqueOrThrow({ where: { id: z.id } })).status, "WITHDRAWN")
    assert.equal((await svc.getMyContractView(db, ZOE)).signatures.length, 0)
    refused(await svc.signMine(db, ZOE, z.id, { name: "Zoé Roux", accept: true }, NOW), STAFF_ERRORS.notPending)
  })
  it("contrat signé : suppression refusée ; contrat jamais signé : supprimé avec ses demandes", async () => {
    refused(await hours.deleteContract(db, ADMIN, "cL"), STAFF_ERRORS.signedContract)
    assert.equal(await db.employeeContract.count({ where: { id: "cL" } }), 1)
    ok(await hours.deleteContract(db, ADMIN, "cZ"))
    assert.deepEqual([await db.employeeContract.count({ where: { id: "cZ" } }), await db.employeeContractSignature.count({ where: { contractId: "cZ" } })], [0, 0])
  })
  it("état par contrat pour la page Contrats : la dernière demande non retirée", async () => {
    const map = await svc.latestSignatureByContract(db, "coA")
    assert.deepEqual([...map.keys()], ["cL"])
    assert.equal(map.get("cL")?.status, "DECLINED")
    assert.equal((await svc.latestSignatureByContract(db, "coB")).size, 0)
    assert.deepEqual((await svc.listEmployeeSignatures(db, "coA", "eL")).map((s) => s.id).sort(), [first, second].sort())
    assert.equal((await svc.listEmployeeSignatures(db, "coB", "eL")).length, 0)
  })
})

describe("services", () => {
  let atelier = "", compta = ""
  it("création, doublon sans accents ni casse, nom vide ; même nom possible dans une autre société", async () => {
    atelier = ok(await svc.createDepartment(db, ADMIN, "  Atelier ")).id
    compta = ok(await svc.createDepartment(db, ADMIN, "Comptabilité")).id
    refused(await svc.createDepartment(db, ADMIN, "comptabilite"), STAFF_ERRORS.departmentTaken)
    refused(await svc.createDepartment(db, ADMIN, "   "), STAFF_ERRORS.departmentName)
    ok(await svc.createDepartment(db, ADMIN_B, "Atelier"))
    const same = await Promise.all([1, 2, 3].map(() => svc.createDepartment(db, ADMIN, "Bureau")))
    assert.equal(same.filter((r) => r.ok).length, 1)
    assert.equal(await db.hrDepartment.count({ where: { companyId: "coA" } }), 3)
  })
  it("un salarié a un service au plus ; changement, retrait ; service ou salarié d'une autre société refusés", async () => {
    ok(await svc.assignDepartment(db, ADMIN, "eL", atelier))
    ok(await svc.assignDepartment(db, ADMIN, "eZ", atelier))
    ok(await svc.assignDepartment(db, ADMIN, "eL", compta))
    assert.equal(await db.employeeDepartment.count({ where: { employeeId: "eL" } }), 1)
    assert.equal(await svc.departmentOfEmployee(db, "coA", "eL"), "Comptabilité")
    const foreign = await db.hrDepartment.findFirstOrThrow({ where: { companyId: "coB" } })
    refused(await svc.assignDepartment(db, ADMIN, "eL", foreign.id), STAFF_ERRORS.department)
    refused(await svc.assignDepartment(db, ADMIN, "eB", atelier), STAFF_ERRORS.departmentEmployee)
    refused(await svc.assignDepartment(db, ADMIN_B, "eL", foreign.id), STAFF_ERRORS.departmentEmployee)
    assert.equal(await svc.departmentOfEmployee(db, "coA", "eL"), "Comptabilité")
    assert.equal(await svc.departmentOfEmployee(db, "coB", "eL"), null)
    const view = await svc.getDepartmentsView(db, "coA")
    assert.deepEqual(view.departments.map((d) => [d.name, d.members]), [["Atelier", 1], ["Bureau", 0], ["Comptabilité", 1]])
    assert.deepEqual(view.employees.map((e) => [e.id, e.departmentId]), [["eA", null], ["eL", compta], ["eZ", atelier]])
    ok(await svc.assignDepartment(db, ADMIN, "eL", ""))
    assert.equal(await svc.departmentOfEmployee(db, "coA", "eL"), null)
  })
  it("renommer (doublon refusé, même nom accepté) et supprimer : les salariés restent, sans service", async () => {
    refused(await svc.renameDepartment(db, ADMIN, atelier, "COMPTABILITE"), STAFF_ERRORS.departmentTaken)
    ok(await svc.renameDepartment(db, ADMIN, atelier, "atelier"))
    refused(await svc.renameDepartment(db, ADMIN_B, atelier, "Autre"), STAFF_ERRORS.department)
    refused(await svc.deleteDepartment(db, ADMIN_B, atelier), STAFF_ERRORS.department)
    ok(await svc.deleteDepartment(db, ADMIN, atelier))
    assert.deepEqual([await db.hrDepartment.count({ where: { id: atelier } }), await db.employeeDepartment.count({ where: { employeeId: "eZ" } }), await db.employee.count({ where: { id: "eZ", active: true } })], [0, 0, 1])
    assert.equal(await db.hrDepartment.count({ where: { companyId: "coB" } }), 1)
    const log = await db.historyLog.findMany({ where: { entityType: "HrDepartment", companyId: "coA" }, select: { detail: true } })
    for (const l of log) assert.doesNotMatch(l.detail ?? "", /Léo|Zoé|Atelier|Comptabilité/)
  })
})
