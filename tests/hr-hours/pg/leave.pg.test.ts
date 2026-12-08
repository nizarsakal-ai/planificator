/**
 * Heures RH, lot 2 : service des congés sur une base PostgreSQL JETABLE, jeu SYNTHÉTIQUE. Règles par société, ajustements
 * tracés, soldes calculés, isolation entre sociétés, bornes garanties en base.
 * Exécution : TEST_PG_ADMIN_URL=postgresql://postgres@127.0.0.1:5432/postgres \
 *   sh tests/billing/pg/with-disposable-db.sh hr_leave npm run test:hr-leave:pg
 */
import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import { PrismaClient } from "@prisma/client"
import { parseDay } from "@/lib/hr-hours/hr-hours.core"
import { LEAVE_ERRORS, defaultPolicy } from "@/lib/hr-hours/leave.core"
import * as svc from "@/lib/hr-hours/leave.service"

const db = new PrismaClient()
const A = { companyId: "coA", userId: "uA" }
const B = { companyId: "coB", userId: "uB" }
const today = parseDay("2026-12-08") as Date
const vacation = { kind: "VACATION", enabled: true, countingMethod: "WORKING_DAYS_6", accrualPerMonth: "2,5", annualAllowance: "", annualCap: "30", periodStartMonth: "6", allowAnticipated: false }
const rtt = { kind: "RTT", enabled: true, countingMethod: "WORKING_DAYS_5", accrualPerMonth: "", annualAllowance: "10", annualCap: "", periodStartMonth: "1", allowAnticipated: false }
const rejects = (p: Promise<unknown>, pattern: RegExp) => assert.rejects(p, (e: Error) => pattern.test(e.message))

before(async () => {
  for (const sqlText of [
    `INSERT INTO companies(id,name,slug,"updatedAt") VALUES ('coA','A','a',now()),('coB','B','b',now())`,
    `INSERT INTO users(id,email,password,"updatedAt") VALUES ('uA','a@x.test','x',now()),('uA2','a2@x.test','x',now()),('uB','b@x.test','x',now())`,
    `INSERT INTO employees(id,"userId","companyId","firstName","lastName",role,"updatedAt") VALUES ('eA','uA','coA','Ana','Martin','ADMIN',now()),('eA2','uA2','coA','Léo','Petit','EMPLOYEE',now()),('eB','uB','coB','Bob','Durand','ADMIN',now())`,
    `INSERT INTO employee_contracts(id,"companyId","employeeId",type,"startDate","weeklyMinutes","createdById","updatedAt") VALUES ('c1','coA','eA','CDI','2025-06-01',2100,'uA',now()),('c2','coB','eB','CDI','2025-06-01',2100,'uB',now())`,
    `INSERT INTO absences(id,"employeeId","companyId",type,status,"startDate","endDate","updatedAt") VALUES
      ('ab1','eA','coA','VACATION','APPROVED','2026-08-03','2026-08-15',now()),
      ('ab2','eA','coA','VACATION','PENDING','2026-12-21','2026-12-24',now()),
      ('ab3','eA','coA','RTT','APPROVED','2026-09-11','2026-09-14',now()),
      ('ab4','eA','coA','SICK','APPROVED','2026-10-05','2026-10-09',now()),
      ('ab5','eB','coB','VACATION','APPROVED','2026-08-03','2026-08-08',now())`,
  ]) await db.$executeRawUnsafe(sqlText)
})
after(() => db.$disconnect())

describe("règles", () => {
  it("sans enregistrement : valeurs par défaut (congés payés actifs, RTT et repos éteints)", async () => {
    const policies = await svc.getPolicies(db, "coA")
    assert.deepEqual(policies.map((p) => [p.kind, p.enabled, p.saved]), [["VACATION", true, false], ["RTT", false, false], ["COMP_REST", false, false]])
    assert.deepEqual({ ...policies[0], saved: undefined }, { ...defaultPolicy("VACATION"), saved: undefined })
  })
  it("enregistrement, puis modification de la même ligne ; refus d'une saisie invalide ; chaque société a les siennes", async () => {
    assert.deepEqual(await svc.savePolicy(db, A, rtt), { ok: true, value: undefined })
    assert.deepEqual(await svc.savePolicy(db, A, { ...rtt, annualAllowance: "12" }), { ok: true, value: undefined })
    assert.equal(await db.leavePolicy.count({ where: { companyId: "coA" } }), 1)
    assert.deepEqual(await svc.savePolicy(db, A, { ...rtt, periodStartMonth: "13" }), { ok: false, error: LEAVE_ERRORS.month })
    assert.equal((await svc.getPolicies(db, "coA"))[1].annualAllowanceX100, 1200)
    assert.equal((await svc.getPolicies(db, "coB"))[1].saved, false)
    assert.equal(await db.historyLog.count({ where: { companyId: "coA", entityType: "LeavePolicy" } }), 2)
    assert.deepEqual(await svc.savePolicy(db, A, rtt), { ok: true, value: undefined })
  })
  it("base : une seule règle par société et par type ; mois et taux bornés", async () => {
    await rejects(db.leavePolicy.create({ data: { companyId: "coA", kind: "RTT", countingMethod: "WORKING_DAYS_5", periodStartMonth: 1, updatedById: "uA" } }), /Unique constraint/)
    await rejects(db.leavePolicy.create({ data: { companyId: "coB", kind: "RTT", countingMethod: "WORKING_DAYS_5", periodStartMonth: 13, updatedById: "uB" } }), /leave_policies_month_bound|check constraint/i)
    await rejects(db.leavePolicy.create({ data: { companyId: "coB", kind: "RTT", countingMethod: "WORKING_DAYS_5", periodStartMonth: 1, accrualPerMonthX100: 1001, updatedById: "uB" } }), /leave_policies_accrual_bound|check constraint/i)
    await rejects(db.leavePolicy.create({ data: { companyId: "inconnue", kind: "RTT", countingMethod: "WORKING_DAYS_5", periodStartMonth: 1, updatedById: "uB" } }), /Foreign key constraint/)
  })
})

describe("ajustements", () => {
  it("création tracée ; salarié d'une autre société introuvable ; saisie invalide refusée", async () => {
    const r = await svc.addAdjustment(db, A, "eA2", { kind: "VACATION", days: "12", effectiveDate: "2026-06-01", reason: "Reprise du solde" })
    assert.ok(r.ok)
    assert.deepEqual(await svc.addAdjustment(db, A, "eB", { kind: "VACATION", days: "1", effectiveDate: "2026-06-01", reason: "x" }), { ok: false, error: LEAVE_ERRORS.employee })
    assert.deepEqual(await svc.addAdjustment(db, B, "eA", { kind: "VACATION", days: "1", effectiveDate: "2026-06-01", reason: "x" }), { ok: false, error: LEAVE_ERRORS.employee })
    assert.deepEqual(await svc.addAdjustment(db, A, "eA", { kind: "VACATION", days: "0", effectiveDate: "2026-06-01", reason: "x" }), { ok: false, error: LEAVE_ERRORS.days })
    assert.equal(await db.leaveAdjustment.count(), 1)
    assert.equal(await db.historyLog.count({ where: { companyId: "coA", entityType: "LeaveAdjustment", action: "CREATED" } }), 1)
  })
  it("base : jamais zéro, motif non vide, salarié et société cohérents", async () => {
    const base = { kind: "VACATION" as const, effectiveDate: today, createdById: "uA" }
    await rejects(db.leaveAdjustment.create({ data: { ...base, companyId: "coA", employeeId: "eA", daysX100: 0, reason: "x" } }), /leave_adjustments_days_bound|check constraint/i)
    await rejects(db.leaveAdjustment.create({ data: { ...base, companyId: "coA", employeeId: "eA", daysX100: 100, reason: "" } }), /leave_adjustments_reason_bound|check constraint/i)
    await rejects(db.leaveAdjustment.create({ data: { ...base, companyId: "coB", employeeId: "eA", daysX100: 100, reason: "x" } }), /Foreign key constraint/)
  })
})

describe("soldes", () => {
  it("vue de la société A : congés payés et RTT ; chiffres du salarié avec contrat", async () => {
    const v = await svc.getBalancesView(db, "coA", today)
    assert.deepEqual(v.enabledKinds, ["VACATION", "RTT"])
    assert.deepEqual(v.employees.map((e) => e.id), ["eA", "eA2"])
    const ana = v.rows.find((r) => r.employeeId === "eA")
    assert.ok(ana && ana.hasContract)
    const [vac, r] = ana.balances
    assert.deepEqual([vac.kind, vac.carriedX100, vac.takenX100, vac.pendingX100, vac.availableX100, vac.afterPendingX100], ["VACATION", 3000, 1100, 400, 1900, 1500])
    assert.deepEqual([r.kind, r.grantedX100, r.takenX100, r.availableX100], ["RTT", 1000, 200, 800])
  })
  it("salarié sans contrat : rien d'acquis, seul l'ajustement compte", async () => {
    const v = await svc.getBalancesView(db, "coA", today)
    const leo = v.rows.find((r) => r.employeeId === "eA2")
    assert.ok(leo && !leo.hasContract)
    assert.deepEqual([leo.balances[0].carriedX100, leo.balances[0].adjustmentsX100, leo.balances[0].availableX100], [0, 1200, 1200])
    assert.equal(v.adjustments.length, 1)
    assert.equal(v.adjustments[0].employee.lastName, "Petit")
  })
  it("isolation : la société B ne voit ni les règles, ni les absences, ni les ajustements de A", async () => {
    const v = await svc.getBalancesView(db, "coB", today)
    assert.deepEqual(v.enabledKinds, ["VACATION"])
    assert.deepEqual(v.rows.map((r) => r.employeeId), ["eB"])
    assert.deepEqual([v.rows[0].balances[0].takenX100, v.rows[0].balances[0].availableX100], [600, 2400])
    assert.equal(v.adjustments.length, 0)
  })
  it("soldes d'un seul salarié ; type désactivé : il disparaît des soldes", async () => {
    assert.deepEqual((await svc.getEmployeeBalances(db, "coA", "eA", today)).map((b) => b.kind), ["VACATION", "RTT"])
    assert.deepEqual(await svc.savePolicy(db, A, { ...rtt, enabled: false }), { ok: true, value: undefined })
    assert.deepEqual((await svc.getEmployeeBalances(db, "coA", "eA", today)).map((b) => b.kind), ["VACATION"])
    assert.deepEqual(await svc.getEmployeeBalances(db, "coA", "eB", today).then((b) => b.map((x) => x.availableX100)), [0])
    assert.deepEqual(await svc.savePolicy(db, A, { ...vacation, enabled: false }), { ok: true, value: undefined })
    assert.deepEqual(await svc.getEmployeeBalances(db, "coA", "eA", today), [])
  })
  it("types d'absence supplémentaires : fermés sans les deux drapeaux, puis ceux dont la règle est active", async () => {
    const saved = { hours: process.env.HR_HOURS_ENABLED, leave: process.env.HR_LEAVE_ENABLED }
    try {
      delete process.env.HR_HOURS_ENABLED; delete process.env.HR_LEAVE_ENABLED
      assert.deepEqual(await svc.openExtraAbsenceTypes(db, "coA"), [])
      process.env.HR_HOURS_ENABLED = "true"; process.env.HR_LEAVE_ENABLED = "true"
      assert.deepEqual(await svc.openExtraAbsenceTypes(db, "coA"), [])
      assert.deepEqual(await svc.savePolicy(db, A, rtt), { ok: true, value: undefined })
      assert.deepEqual(await svc.openExtraAbsenceTypes(db, "coA"), ["RTT"])
      assert.deepEqual(await svc.openExtraAbsenceTypes(db, "coB"), [])
    } finally {
      if (saved.hours === undefined) delete process.env.HR_HOURS_ENABLED; else process.env.HR_HOURS_ENABLED = saved.hours
      if (saved.leave === undefined) delete process.env.HR_LEAVE_ENABLED; else process.env.HR_LEAVE_ENABLED = saved.leave
    }
  })
})
