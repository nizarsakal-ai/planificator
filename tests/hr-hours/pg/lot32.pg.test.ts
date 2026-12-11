/**
 * Heures RH, lot 32 sur une base PostgreSQL JETABLE, jeu SYNTHÉTIQUE : reprise des notes de frais validées dans une
 * période de pré-paie — seulement les validées du mois, des salariés actifs de la société ; jamais deux fois ; une
 * variable supprimée libère la note ; période clôturée refusée ; journal sans montant.
 * Exécution : TEST_PG_ADMIN_URL=... sh tests/billing/pg/with-disposable-db.sh hr_lot32 npm run test:hr-lot32:pg
 */
import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import { PrismaClient } from "@prisma/client"
import * as svc from "@/lib/payroll-prep/prepay.service"
import { AUDIT_EXPENSES_IMPORTED, NOTHING_TO_IMPORT } from "@/lib/payroll-prep/expense-import.core"
import { PREPAY_ERRORS } from "@/lib/payroll-prep/prepay.core"

const db = new PrismaClient()
const ADMIN = { companyId: "coA", userId: "uA" }
const ADMIN_B = { companyId: "coB", userId: "uB" }
const PERIOD = { id: "pDec", year: 2026, month: 12 }

before(async () => {
  for (const q of [
    `INSERT INTO companies(id,name,slug,"updatedAt") VALUES ('coA','A','a',now()),('coB','B','b',now())`,
    `INSERT INTO users(id,email,password,"updatedAt") VALUES ('uA','a@x.test','x',now()),('uL','l@x.test','x',now()),('uP','p@x.test','x',now()),('uB','b@x.test','x',now())`,
    `INSERT INTO employees(id,"userId","companyId","firstName","lastName",role,active,"createdAt","updatedAt") VALUES
      ('eA','uA','coA','Ana','Martin','ADMIN',true,now(),now()),('eL','uL','coA','Léo','Petit','EMPLOYEE',true,now(),now()),
      ('eP','uP','coA','Paul','Parti','EMPLOYEE',false,now(),now()),('eB','uB','coB','Bob','Durand','ADMIN',true,now(),now())`,
    `INSERT INTO payroll_periods(id,"companyId",year,month,"createdById","updatedAt") VALUES ('pDec','coA',2026,12,'uA',now()),('pNov','coA',2026,11,'uA',now()),('pB','coB',2026,12,'uB',now())`,
    `INSERT INTO expense_reports(id,"employeeId","companyId",date,amount,category,description,status,"updatedAt") VALUES
      ('x1','eL','coA','2026-12-01',12.5,'REPAS','Déjeuner chantier','APPROVED',now()),
      ('x2','eL','coA','2026-12-31',80.1,'TRANSPORT','Péage','APPROVED',now()),
      ('x3','eL','coA','2026-12-05',30,'REPAS','En attente','PENDING',now()),
      ('x4','eL','coA','2026-12-06',40,'REPAS','Refusée','REJECTED',now()),
      ('x5','eL','coA','2026-11-30',50,'REPAS','Mois précédent','APPROVED',now()),
      ('x6','eL','coA','2027-01-01',60,'REPAS','Mois suivant','APPROVED',now()),
      ('x7','eP','coA','2026-12-02',70,'REPAS','Salarié parti','APPROVED',now()),
      ('x8','eB','coB','2026-12-02',90,'REPAS','Autre société','APPROVED',now())`,
  ]) await db.$executeRawUnsafe(q)
})
after(async () => { await db.$disconnect() })

const expenseVars = (periodId: string) => db.payrollManualVariable.findMany({ where: { periodId, kind: "EXPENSE" }, select: { id: true, employeeId: true, amountCents: true, label: true }, orderBy: { label: "asc" } })

describe("reprise des notes de frais", () => {
  it("aperçu puis reprise : validées du mois, salariés actifs de la société", async () => {
    const pre = await svc.previewExpenseImport(db, "coA", PERIOD)
    assert.deepEqual(pre, { count: 2, totalCents: BigInt(9260), invalid: 0 })
    const r = await svc.importExpenseReports(db, ADMIN, "pDec")
    assert.deepEqual(r, { ok: true, value: { count: 2, invalid: 0 } })
    const v = await expenseVars("pDec")
    assert.deepEqual(v.map((x) => [x.employeeId, x.amountCents, x.label]), [
      ["eL", BigInt(1250), "Note de frais · Repas · 01/12 · réf. x1"],
      ["eL", BigInt(8010), "Note de frais · Transport · 31/12 · réf. x2"],
    ])
    const log = await db.historyLog.findMany({ where: { entityId: "pDec", detail: AUDIT_EXPENSES_IMPORTED }, select: { detail: true } })
    assert.equal(log.length, 1)
  })
  it("jamais deux fois ; une variable supprimée libère sa note", async () => {
    assert.deepEqual(await svc.importExpenseReports(db, ADMIN, "pDec"), { ok: false, error: NOTHING_TO_IMPORT })
    const [first] = await expenseVars("pDec")
    assert.deepEqual(await svc.removeVariable(db, ADMIN, first.id), { ok: true, value: undefined })
    assert.deepEqual(await svc.previewExpenseImport(db, "coA", PERIOD), { count: 1, totalCents: BigInt(1250), invalid: 0 })
    assert.deepEqual(await svc.importExpenseReports(db, ADMIN, "pDec"), { ok: true, value: { count: 1, invalid: 0 } })
    assert.equal((await expenseVars("pDec")).length, 2)
  })
  it("isolation : la période d'une autre société est refusée ; ses notes ne fuient pas", async () => {
    assert.deepEqual(await svc.importExpenseReports(db, ADMIN, "pB"), { ok: false, error: PREPAY_ERRORS.notFound })
    assert.deepEqual(await svc.importExpenseReports(db, ADMIN_B, "pB"), { ok: true, value: { count: 1, invalid: 0 } })
    assert.deepEqual((await expenseVars("pB")).map((x) => x.employeeId), ["eB"])
  })
  it("mois de la période ; période clôturée refusée ; montant invalide mis de côté", async () => {
    assert.deepEqual(await svc.previewExpenseImport(db, "coA", { id: "pNov", year: 2026, month: 11 }), { count: 1, totalCents: BigInt(5000), invalid: 0 })
    await db.$executeRawUnsafe(`UPDATE payroll_periods SET status='CLOSED', snapshot='{}'::jsonb, "snapshotSha256"=repeat('a',64), "closedById"='uA', "closedAt"=now() WHERE id='pNov'`)
    assert.deepEqual(await svc.importExpenseReports(db, ADMIN, "pNov"), { ok: false, error: PREPAY_ERRORS.closed })
    await db.$executeRawUnsafe(`INSERT INTO expense_reports(id,"employeeId","companyId",date,amount,category,description,status,"updatedAt") VALUES ('x9','eL','coA','2026-12-10',0,'OTHER','Zéro','APPROVED',now())`)
    assert.deepEqual(await svc.previewExpenseImport(db, "coA", PERIOD), { count: 0, totalCents: BigInt(0), invalid: 1 })
    const r = await svc.importExpenseReports(db, ADMIN, "pDec")
    assert.equal(r.ok, false)
  })
})
