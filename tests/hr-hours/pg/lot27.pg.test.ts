/**
 * Heures RH, lot 27 sur une base PostgreSQL JETABLE, jeu SYNTHÉTIQUE : attestation envoyée à côté d'une demande de
 * contrat en attente, une seule attestation en attente à la fois (service et base), signée après une modification du
 * contrat, PDF sans termes, isolation entre sociétés.
 * Exécution : TEST_PG_ADMIN_URL=... sh tests/billing/pg/with-disposable-db.sh hr_lot27 npm run test:hr-lot27:pg
 */
import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import { PrismaClient } from "@prisma/client"
import { STAFF_ERRORS, signatureState } from "@/lib/hr-hours/staff.core"
import * as svc from "@/lib/hr-hours/staff.service"

const db = new PrismaClient()
const ADMIN = { companyId: "coA", userId: "uA" }
const ADMIN_B = { companyId: "coB", userId: "uB" }
const LEO = { companyId: "coA", userId: "uL", employeeId: "eL" }
const NOW = new Date("2026-12-10T09:00:00Z")
const ok = <T>(r: { ok: true; value: T } | { ok: false; error: string }): T => { assert.ok(r.ok, r.ok ? "" : r.error); return (r as { ok: true; value: T }).value }
const refused = (r: { ok: boolean; error?: string }, error: string) => assert.deepEqual(r, { ok: false, error })
const TEXT = "Je soussigné(e) Léo Petit reconnais avoir reçu un casque et des chaussures de sécurité."
let contractReq = "", att = ""

before(async () => {
  for (const q of [
    `INSERT INTO companies(id,name,slug,"updatedAt") VALUES ('coA','A','a',now()),('coB','B','b',now())`,
    `INSERT INTO users(id,email,password,"updatedAt") VALUES ('uA','a@x.test','x',now()),('uL','l@x.test','x',now()),('uB','b@x.test','x',now())`,
    `INSERT INTO employees(id,"userId","companyId","firstName","lastName",role,active,"createdAt","updatedAt") VALUES
      ('eA','uA','coA','Ana','Martin','ADMIN',true,now(),now()),('eL','uL','coA','Léo','Petit','EMPLOYEE',true,now(),now()),('eB','uB','coB','Bob','Durand','ADMIN',true,now(),now())`,
    `INSERT INTO employee_contracts(id,"companyId","employeeId",type,"startDate","weeklyMinutes","createdById","updatedAt") VALUES ('cL','coA','eL','CDI','2026-02-02',2100,'uA',now())`,
  ]) await db.$executeRawUnsafe(q)
})
after(async () => { await db.$disconnect() })

describe("attestation", () => {
  it("envoyée à côté d'une demande de contrat en attente ; termes vides ; journal et notification", async () => {
    contractReq = ok(await svc.requestSignature(db, ADMIN, "cL", { kind: "CONTRACT", title: "", body: "" })).id
    att = ok(await svc.requestSignature(db, ADMIN, "cL", { kind: "ATTESTATION", title: "Remise d'équipements", body: TEXT })).id
    const row = await db.employeeContractSignature.findUniqueOrThrow({ where: { id: att } })
    assert.deepEqual([row.kind, row.title, row.body, row.terms, row.status], ["ATTESTATION", "Remise d'équipements", TEXT, "", "PENDING"])
    const log = await db.historyLog.findFirstOrThrow({ where: { entityId: att }, select: { detail: true } })
    assert.equal(log.detail, "Signature d'une attestation demandée au salarié.")
  })
  it("une seule attestation en attente : refusée par le service, et par la base si on force", async () => {
    refused(await svc.requestSignature(db, ADMIN, "cL", { kind: "ATTESTATION", title: "", body: "Autre" }), STAFF_ERRORS.pendingAttestation)
    refused(await svc.requestSignature(db, ADMIN, "cL", { kind: "AMENDMENT", title: "", body: "" }), STAFF_ERRORS.pending)
    refused(await svc.requestSignature(db, ADMIN, "cL", { kind: "ATTESTATION", title: "", body: "" }), STAFF_ERRORS.attestationBody)
    refused(await svc.requestSignature(db, ADMIN_B, "cL", { kind: "ATTESTATION", title: "", body: "x" }), STAFF_ERRORS.contract)
    await assert.rejects(db.$executeRawUnsafe(`INSERT INTO employee_contract_signatures(id,"companyId","contractId","employeeId",kind,title,terms,"contentHash","requestedById") VALUES ('dupA','coA','cL','eL','ATTESTATION','t','','h','uA')`))
    await assert.rejects(db.$executeRawUnsafe(`INSERT INTO employee_contract_signatures(id,"companyId","contractId","employeeId",kind,title,terms,"contentHash","requestedById") VALUES ('dupC','coA','cL','eL','AMENDMENT','t','t','h','uA')`))
  })
  it("le contrat change : le contrat ne peut plus être signé, l'attestation si ; elle reste « signée »", async () => {
    await db.employeeContract.update({ where: { id: "cL" }, data: { weeklyMinutes: 2340 } })
    refused(await svc.signMine(db, LEO, contractReq, { name: "Léo Petit", accept: true }, NOW), STAFF_ERRORS.changed)
    ok(await svc.signMine(db, LEO, att, { name: "Leo PETIT", accept: true }, NOW))
    const row = await db.employeeContractSignature.findUniqueOrThrow({ where: { id: att } })
    assert.deepEqual([row.status, row.signerName, row.respondedAt?.toISOString()], ["SIGNED", "Leo PETIT", NOW.toISOString()])
    assert.equal(signatureState(row, "CDI · 39 h"), "SIGNED")
    // Après signature, une nouvelle attestation peut partir.
    ok(await svc.requestSignature(db, ADMIN, "cL", { kind: "ATTESTATION", title: "", body: "Charte informatique lue." }))
  })
  it("l'état des contrats (page Contrats) ignore les attestations", async () => {
    const map = await svc.latestSignatureByContract(db, "coA")
    assert.equal(map.get("cL")?.status, "PENDING") // la demande de contrat, pas l'attestation signée
  })
})
