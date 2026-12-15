/**
 * Heures RH, lot 9 sur une base PostgreSQL JETABLE, jeu SYNTHÉTIQUE : acompte demandé puis retiré par le salarié, décision
 * notifiée, demi-journées dans la pré-paie, courbe des effectifs, isolation entre sociétés.
 * Exécution : TEST_PG_ADMIN_URL=postgresql://postgres@127.0.0.1:5432/postgres \
 *   sh tests/billing/pg/with-disposable-db.sh hr_lot9 npm run test:hr-lot9:pg
 */
import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import { PrismaClient } from "@prisma/client"
import { parseDay } from "@/lib/hr-hours/hr-hours.core"
import { getHeadcountSeries } from "@/lib/hr-hours/headcount.service"
import { readSnapshot } from "@/lib/payroll-prep/prepay.core"
import * as prepay from "@/lib/payroll-prep/prepay.service"
import { getPeriodView } from "@/lib/payroll-prep/queries"
import { PAYROLL_DETAIL_ERRORS } from "@/lib/payroll-prep/payroll-detail.core"
import * as svc from "@/lib/payroll-prep/payroll-detail.service"

const db = new PrismaClient()
const ADMIN = { companyId: "coA", userId: "uA" }
const LEO = { companyId: "coA", userId: "uL", employeeId: "eL" }
const ZOE = { companyId: "coA", userId: "uZ", employeeId: "eZ" }
const BOB = { companyId: "coB", userId: "uB", employeeId: "eB" }
const TODAY = parseDay("2026-12-08") as Date
const NOW = new Date("2026-12-08T09:00:00Z")
const ok = <T>(r: { ok: true; value: T } | { ok: false; error: string }): T => { assert.ok(r.ok, r.ok ? "" : r.error); return (r as { ok: true; value: T }).value }
const refused = (r: { ok: boolean; error?: string }, error: string) => assert.deepEqual(r, { ok: false, error })
const flags = (on: boolean) => { for (const k of ["HR_HOURS_ENABLED", "HR_ATTENDANCE_ENABLED", "HR_PAYROLL_ENABLED", "HR_LEAVE_ENABLED"]) { if (on) process.env[k] = "true"; else delete process.env[k] } }
const ask = (self: typeof LEO, month = "2026-12", amount = "150,00", note = "") => svc.requestMyAdvance(db, self, { month, amount, note }, TODAY)
let first = ""

before(async () => {
  for (const sqlText of [
    `INSERT INTO companies(id,name,slug,"updatedAt") VALUES ('coA','A','a',now()),('coB','B','b',now())`,
    `INSERT INTO users(id,email,password,"updatedAt") VALUES ('uA','a@x.test','x',now()),('uL','l@x.test','x',now()),('uZ','z@x.test','x',now()),('uO','o@x.test','x',now()),('uB','b@x.test','x',now())`,
    `INSERT INTO employees(id,"userId","companyId","firstName","lastName",role,active,"hiredAt","createdAt","updatedAt") VALUES
      ('eA','uA','coA','Ana','Martin','ADMIN',true,'2025-01-06','2025-01-06','2026-12-01'),
      ('eL','uL','coA','Léo','Petit','EMPLOYEE',true,NULL,'2026-03-10','2026-12-01'),
      ('eZ','uZ','coA','Zoé','Roux','EMPLOYEE',true,'2026-06-01','2026-06-01','2026-12-01'),
      ('eO','uO','coA','Old','Parti','EMPLOYEE',false,'2025-09-01','2025-09-01','2026-12-01'),
      ('eB','uB','coB','Bob','Durand','ADMIN',true,'2024-01-01','2024-01-01','2026-12-01')`,
    `INSERT INTO employee_contracts(id,"companyId","employeeId",type,"startDate","endDate","weeklyMinutes","createdById","updatedAt") VALUES
      ('cL','coA','eL','CDI','2026-02-02',NULL,2100,'uA',now()),('cO','coA','eO','CDD','2025-09-01','2026-08-31',2100,'uA',now())`,
    // Léo : lundi 7 décembre, absent l'après-midi (il pointe le matin) ; mardi 8, journée entière ; Zoé : demi-journée en attente.
    `INSERT INTO absences(id,"employeeId","companyId",type,status,"startDate","endDate","startsAfternoon","endsAtNoon","updatedAt") VALUES
      ('h1','eL','coA','VACATION','APPROVED','2026-12-07','2026-12-07',true,false,now()),
      ('h2','eL','coA','SICK','APPROVED','2026-12-08','2026-12-08',false,false,now()),
      ('h3','eA','coA','VACATION','APPROVED','2026-12-10','2026-12-14',true,true,now())`,
    `INSERT INTO timeclocks(id,"employeeId","companyId",date,"checkInAt","checkOutAt","updatedAt") VALUES ('t1','eL','coA','2026-12-07','2026-12-07T07:00:00Z','2026-12-07T11:00:00Z',now())`,
  ]) await db.$executeRawUnsafe(sqlText)
  flags(true)
})
after(async () => { flags(false); await db.$disconnect() })

describe("acompte demandé par le salarié", () => {
  it("demande en attente, au nom de la fiche de la session ; les administrateurs sont prévenus, sans montant ni nom", async () => {
    first = ok(await ask(LEO, "2026-12", "150,00", "Réparation voiture")).id
    const row = await db.salaryAdvance.findUniqueOrThrow({ where: { id: first } })
    assert.deepEqual([row.companyId, row.employeeId, row.status, row.amountCents, row.year, row.month, row.note, row.createdById, row.decidedById], ["coA", "eL", "PENDING", BigInt(15000), 2026, 12, "Réparation voiture", "uL", null])
    const notes = await db.notification.findMany({ where: { companyId: "coA" }, select: { userId: true, title: true, message: true, link: true } })
    assert.deepEqual(notes.map((n) => [n.userId, n.title, n.link]), [["uA", "Demande d'acompte", "/planning-horaire/acomptes"]])
    assert.doesNotMatch(notes[0].message, /150|Léo|Petit/)
    const log = await db.historyLog.findMany({ where: { entityType: "SalaryAdvance", entityId: first }, select: { actorId: true, action: true, detail: true, companyId: true } })
    assert.deepEqual(log, [{ actorId: "uL", action: "CREATED", detail: "Demande d'acompte faite par le salarié.", companyId: "coA" }])
  })
  it("mois hors du mois en cours et du suivant, montant ou note invalides : refusés sans écriture", async () => {
    const before = await db.salaryAdvance.count()
    for (const m of ["2026-11", "2027-02", "2026-10"]) refused(await ask(LEO, m), PAYROLL_DETAIL_ERRORS.selfMonth)
    refused(await ask(LEO, "2026-13"), PAYROLL_DETAIL_ERRORS.month)
    assert.equal((await ask(LEO, "2026-12", "0")).ok, false)
    assert.equal((await ask(LEO, "2026-12", "-5")).ok, false)
    refused(await ask(LEO, "2026-12", "10", "x".repeat(201)), PAYROLL_DETAIL_ERRORS.note)
    assert.equal(await db.salaryAdvance.count(), before)
    ok(await ask(LEO, "2027-01", "80"))
  })
  it("fiche qui n'est pas celle de la session, d'une autre société ou désactivée : refusée", async () => {
    refused(await ask({ companyId: "coA", userId: "uZ", employeeId: "eL" }), PAYROLL_DETAIL_ERRORS.employee)
    refused(await ask({ companyId: "coB", userId: "uL", employeeId: "eL" }), PAYROLL_DETAIL_ERRORS.employee)
    refused(await ask({ companyId: "coA", userId: "uO", employeeId: "eO" }), PAYROLL_DETAIL_ERRORS.employee)
  })
  it("trois demandes en attente au plus, même envoyées en même temps", async () => {
    const results = await Promise.all([ask(LEO, "2026-12", "10"), ask(LEO, "2026-12", "11"), ask(LEO, "2026-12", "12")])
    assert.equal(results.filter((r) => r.ok).length, 1)
    for (const r of results.filter((x) => !x.ok)) refused(r, PAYROLL_DETAIL_ERRORS.tooMany)
    assert.equal(await db.salaryAdvance.count({ where: { employeeId: "eL", status: "PENDING" } }), 3)
    // Le plafond est par salarié : Zoé peut toujours demander.
    ok(await ask(ZOE, "2026-12", "50"))
  })
  it("le salarié ne voit que ses demandes", async () => {
    const mine = await svc.listMyAdvances(db, LEO)
    assert.equal(mine.length, 3)
    assert.ok(mine.every((r) => r.cancellable && r.status === "PENDING"))
    assert.equal((await svc.listMyAdvances(db, ZOE)).length, 1)
    assert.deepEqual(await svc.listMyAdvances(db, BOB), [])
  })
  it("retrait : sa propre demande en attente seulement", async () => {
    const zoe = (await svc.listMyAdvances(db, ZOE))[0].id
    refused(await svc.cancelMyAdvance(db, LEO, zoe), PAYROLL_DETAIL_ERRORS.notFound)
    refused(await svc.cancelMyAdvance(db, BOB, first), PAYROLL_DETAIL_ERRORS.notFound)
    refused(await svc.cancelMyAdvance(db, LEO, "nope"), PAYROLL_DETAIL_ERRORS.notFound)
    // Demande saisie par le responsable pour Zoé : elle ne peut pas la retirer elle-même.
    const byAdmin = ok(await svc.createAdvance(db, ADMIN, "eZ", { month: "2026-12", amount: "20", note: "" })).id
    refused(await svc.cancelMyAdvance(db, ZOE, byAdmin), PAYROLL_DETAIL_ERRORS.notYours)
    assert.equal((await svc.listMyAdvances(db, ZOE)).find((r) => r.id === byAdmin)?.cancellable, false)
    ok(await svc.cancelMyAdvance(db, ZOE, zoe))
    assert.equal(await db.salaryAdvance.count({ where: { id: zoe } }), 0)
    const log = await db.historyLog.findFirstOrThrow({ where: { entityType: "SalaryAdvance", entityId: zoe, action: "DELETED" } })
    assert.deepEqual([log.actorId, log.detail], ["uZ", "Demande d'acompte retirée par le salarié."])
    ok(await svc.deleteAdvance(db, ADMIN, byAdmin))
  })
  it("décision du responsable : le salarié est prévenu ; une demande décidée ne se retire plus", async () => {
    ok(await svc.decideAdvance(db, ADMIN, first, "APPROVED", NOW))
    const note = await db.notification.findMany({ where: { userId: "uL" }, select: { title: true, message: true, link: true, companyId: true } })
    assert.deepEqual(note.map((n) => [n.title, n.link, n.companyId]), [["Acompte accordé", "/mes-acomptes", "coA"]])
    assert.doesNotMatch(note[0].message, /150/)
    refused(await svc.cancelMyAdvance(db, LEO, first), PAYROLL_DETAIL_ERRORS.notYours)
    assert.equal((await svc.listMyAdvances(db, LEO)).find((r) => r.id === first)?.cancellable, false)
    const other = (await svc.listMyAdvances(db, LEO)).find((r) => r.status === "PENDING" && r.month === 12) as { id: string }
    ok(await svc.decideAdvance(db, ADMIN, other.id, "REJECTED", NOW))
    assert.deepEqual((await db.notification.findMany({ where: { userId: "uL" }, orderBy: { createdAt: "asc" }, select: { title: true } })).map((n) => n.title), ["Acompte accordé", "Acompte refusé"])
    // Le plafond se libère : une nouvelle demande passe.
    ok(await ask(LEO, "2026-12", "30"))
  })
})

describe("pré-paie : demi-journées", () => {
  let dec = ""
  it("demi-journée comptée 0,5 ; pointage ce jour-là non signalé ; journée entière comptée 1", async () => {
    dec = ok(await prepay.openPeriod(db, ADMIN, 2026, 12, NOW)).id
    const r = await prepay.computePeriod(db, "coA", { id: dec, year: 2026, month: 12 })
    const leo = r.lines.find((l) => l.employeeId === "eL") as { absenceDays: Record<string, number>; workedDays: number }
    assert.deepEqual([leo.absenceDays.VACATION, leo.absenceDays.SICK, leo.workedDays], [0.5, 1, 1])
    assert.deepEqual(r.anomalies.filter((a) => a.code === "WORK_ON_ABSENCE"), [])
    // Ana : du jeudi 10 après-midi au lundi 14 matin = 0,5 + 1 + 0,5 (week-end exclu).
    assert.equal((r.lines.find((l) => l.employeeId === "eA") as { absenceDays: Record<string, number> }).absenceDays.VACATION, 2)
  })
  it("une fois la paie du mois clôturée, plus de demande ni de retrait sur ce mois", async () => {
    for (const a of await db.salaryAdvance.findMany({ where: { companyId: "coA", status: "PENDING", year: 2026, month: 12 } })) ok(await svc.decideAdvance(db, ADMIN, a.id, "REJECTED", NOW))
    const pendingJan = (await svc.listMyAdvances(db, LEO)).find((r) => r.status === "PENDING") as { id: string }
    const closed = ok(await prepay.closePeriod(db, ADMIN, dec, NOW))
    // Instantané relu depuis la base : la demi-journée y est (0,5) et l'empreinte recalculée est celle de la clôture.
    const stored = await db.payrollPeriod.findUniqueOrThrow({ where: { id: dec }, select: { snapshot: true, snapshotSha256: true } })
    const snapshot = readSnapshot(stored.snapshot) as NonNullable<ReturnType<typeof readSnapshot>>
    assert.equal(snapshot.lines.find((l) => l.employeeId === "eL")?.absenceDays.VACATION, 0.5)
    assert.equal(prepay.snapshotSha256(snapshot), closed.sha256)
    assert.equal(stored.snapshotSha256, closed.sha256)
    const view = await getPeriodView(db, "coA", dec)
    assert.equal((view as { intact?: boolean } | null)?.intact, true)
    refused(await ask(LEO, "2026-12", "10"), PAYROLL_DETAIL_ERRORS.closed)
    assert.ok((await svc.listMyAdvances(db, LEO)).filter((r) => r.month === 12).every((r) => !r.cancellable))
    // Le mois suivant reste ouvert.
    ok(await svc.cancelMyAdvance(db, LEO, pendingJan.id))
  })
})

describe("courbe des effectifs", () => {
  it("douze mois pour la société de la session seulement ; sortie au lendemain de la fin du dernier contrat", async () => {
    const a = await getHeadcountSeries(db, "coA", TODAY)
    // Ana (2025), Old (sept. 2025 → 31 août 2026), Léo (contrat du 2 février), Zoé (juin).
    assert.deepEqual(a.map((p) => p.count), [2, 3, 3, 3, 3, 4, 4, 4, 3, 3, 3, 3])
    assert.deepEqual([a[0].year, a[0].month, a[11].month], [2026, 1, 12])
    assert.deepEqual((await getHeadcountSeries(db, "coB", TODAY)).map((p) => p.count), Array(12).fill(1))
    assert.deepEqual((await getHeadcountSeries(db, "nope", TODAY)).map((p) => p.count), Array(12).fill(0))
  })
})
