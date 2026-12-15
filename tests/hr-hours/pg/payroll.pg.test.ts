/**
 * Heures RH, lot 4 : paie préparée sur une base PostgreSQL JETABLE, jeu SYNTHÉTIQUE. Pré-paie enrichie (détail des heures,
 * allers-retours du pointage, acomptes), calcul d'origine intact quand le lot est éteint, acomptes figés par la clôture,
 * réglages de l'export, isolation entre sociétés, bornes garanties en base.
 * Exécution : TEST_PG_ADMIN_URL=postgresql://postgres@127.0.0.1:5432/postgres \
 *   sh tests/billing/pg/with-disposable-db.sh hr_payroll npm run test:hr-payroll:pg
 */
import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import { PrismaClient } from "@prisma/client"
import { punchFromPhone } from "@/lib/hr-hours/attendance.service"
import { PREPAY_ERRORS, readSnapshot } from "@/lib/payroll-prep/prepay.core"
import * as prepay from "@/lib/payroll-prep/prepay.service"
import { getPeriodView } from "@/lib/payroll-prep/queries"
import { PAYROLL_DETAIL_ERRORS, buildPayrollExport } from "@/lib/payroll-prep/payroll-detail.core"
import * as svc from "@/lib/payroll-prep/payroll-detail.service"

const db = new PrismaClient()
const A = { companyId: "coA", userId: "uA" }
const B = { companyId: "coB", userId: "uB" }
const NOW = new Date("2026-12-05T09:00:00Z")
const t = (iso: string) => new Date(iso)
const ok = <T>(r: { ok: true; value: T } | { ok: false; error: string }): T => { assert.ok(r.ok, r.ok ? "" : r.error); return (r as { ok: true; value: T }).value }
const refused = (r: { ok: boolean; error?: string }, error: string) => assert.deepEqual(r, { ok: false, error })
const rejects = (p: Promise<unknown>, pattern: RegExp) => assert.rejects(p, (e: Error) => pattern.test(e.message))
const flags = (on: boolean) => { for (const k of ["HR_HOURS_ENABLED", "HR_ATTENDANCE_ENABLED", "HR_PAYROLL_ENABLED"]) { if (on) process.env[k] = "true"; else delete process.env[k] } }
const lineOf = (lines: { employeeId: string }[], id: string) => lines.find((l) => l.employeeId === id) as never as { workedMinutes: number; workedDays: number; hours?: object; advanceCents?: string }
let nov = "", pending = "", granted = ""

before(async () => {
  for (const sqlText of [
    `INSERT INTO companies(id,name,slug,"updatedAt") VALUES ('coA','A','a',now()),('coB','B','b',now())`,
    `INSERT INTO users(id,email,password,"updatedAt") VALUES ('uA','a@x.test','x',now()),('uA2','a2@x.test','x',now()),('uA3','a3@x.test','x',now()),('uB','b@x.test','x',now())`,
    `INSERT INTO employees(id,"userId","companyId","firstName","lastName",role,active,"updatedAt") VALUES ('eA','uA','coA','Ana','Martin','ADMIN',true,now()),('eA2','uA2','coA','Léo','Petit','EMPLOYEE',true,now()),('eA3','uA3','coA','Zoé','Roux','EMPLOYEE',false,now()),('eB','uB','coB','Bob','Durand','ADMIN',true,now())`,
    `INSERT INTO employee_contracts(id,"companyId","employeeId",type,"startDate","weeklyMinutes","createdById","updatedAt") VALUES ('c1','coA','eA','CDI','2026-01-01',2100,'uA',now())`,
    // Ana, résumés du jour (aucun badgeage). Semaine du 26 octobre (terminée le dimanche 1er novembre) : 5 × 9 h = 45 h.
    // Novembre : 4 × 8 h du 2 au 5, puis le 9 de 21 h à 3 h (heure de Paris), soit 6 h de nuit.
    `INSERT INTO timeclocks(id,"employeeId","companyId",date,"checkInAt","checkOutAt","updatedAt") VALUES
      ('o1','eA','coA','2026-10-26','2026-10-26T07:00:00Z','2026-10-26T16:00:00Z',now()),('o2','eA','coA','2026-10-27','2026-10-27T07:00:00Z','2026-10-27T16:00:00Z',now()),
      ('o3','eA','coA','2026-10-28','2026-10-28T07:00:00Z','2026-10-28T16:00:00Z',now()),('o4','eA','coA','2026-10-29','2026-10-29T07:00:00Z','2026-10-29T16:00:00Z',now()),
      ('o5','eA','coA','2026-10-30','2026-10-30T07:00:00Z','2026-10-30T16:00:00Z',now()),
      ('n1','eA','coA','2026-11-02','2026-11-02T07:00:00Z','2026-11-02T15:00:00Z',now()),('n2','eA','coA','2026-11-03','2026-11-03T07:00:00Z','2026-11-03T15:00:00Z',now()),
      ('n3','eA','coA','2026-11-04','2026-11-04T07:00:00Z','2026-11-04T15:00:00Z',now()),('n4','eA','coA','2026-11-05','2026-11-05T07:00:00Z','2026-11-05T15:00:00Z',now()),
      ('n5','eA','coA','2026-11-09','2026-11-09T20:00:00Z','2026-11-10T02:00:00Z',now()),
      ('b1','eB','coB','2026-11-02','2026-11-02T07:00:00Z','2026-11-02T17:00:00Z',now())`,
  ]) await db.$executeRawUnsafe(sqlText)
  // Léo badge au téléphone le 3 novembre : 8 h–12 h puis 13 h–17 h (heure de Paris) ; le résumé du jour dira 8 h–17 h.
  for (const iso of ["2026-11-03T07:00:00Z", "2026-11-03T11:00:00Z", "2026-11-03T12:00:00Z", "2026-11-03T16:00:00Z"]) ok(await punchFromPhone(db, { companyId: "coA", employeeId: "eA2", position: null }, t(iso)))
  nov = ok(await prepay.openPeriod(db, A, 2026, 11, NOW)).id
})
after(async () => { flags(false); await db.$disconnect() })

describe("acomptes", () => {
  it("demande enregistrée en attente ; salarié inactif, inconnu ou d'une autre société refusé", async () => {
    pending = ok(await svc.createAdvance(db, A, "eA", { month: "2026-11", amount: "100", note: "" })).id
    granted = ok(await svc.createAdvance(db, A, "eA2", { month: "2026-11", amount: "300,00", note: "Avance" })).id
    const row = await db.salaryAdvance.findUniqueOrThrow({ where: { id: granted } })
    assert.deepEqual([row.status, row.amountCents, row.year, row.month, row.note, row.createdById, row.decidedById], ["PENDING", BigInt(30000), 2026, 11, "Avance", "uA", null])
    for (const id of ["eA3", "eB", "nope", ""]) refused(await svc.createAdvance(db, A, id, { month: "2026-11", amount: "10", note: "" }), PAYROLL_DETAIL_ERRORS.employee)
    refused(await svc.createAdvance(db, A, "eA", { month: "2026-13", amount: "10", note: "" }), PAYROLL_DETAIL_ERRORS.month)
  })
  it("décision tracée, une seule fois ; l'acompte d'une autre société est introuvable", async () => {
    ok(await svc.decideAdvance(db, A, granted, "APPROVED", NOW))
    const row = await db.salaryAdvance.findUniqueOrThrow({ where: { id: granted } })
    assert.deepEqual([row.status, row.decidedById, row.decidedAt?.toISOString()], ["APPROVED", "uA", NOW.toISOString()])
    refused(await svc.decideAdvance(db, A, granted, "REJECTED", NOW), PAYROLL_DETAIL_ERRORS.decided)
    refused(await svc.decideAdvance(db, B, pending, "APPROVED", NOW), PAYROLL_DETAIL_ERRORS.notFound)
    refused(await svc.deleteAdvance(db, B, pending), PAYROLL_DETAIL_ERRORS.notFound)
  })
  it("une écriture d'acompte « touche » la période ouverte du mois (une clôture concurrente repart sur un instantané neuf)", async () => {
    const before = (await db.payrollPeriod.findUniqueOrThrow({ where: { id: nov } })).updatedAt
    const extra = ok(await svc.createAdvance(db, A, "eA", { month: "2026-11", amount: "5", note: "" })).id
    assert.ok((await db.payrollPeriod.findUniqueOrThrow({ where: { id: nov } })).updatedAt.getTime() > before.getTime())
    ok(await svc.deleteAdvance(db, A, extra))
    assert.equal(await db.salaryAdvance.count({ where: { id: extra } }), 0)
  })
  it("liste : société de la session seulement, sans les salariés inactifs dans le choix", async () => {
    const v = await svc.listAdvances(db, "coA")
    assert.deepEqual(v.rows.map((r) => [r.employee, r.status, r.amountCents, r.locked]).sort(), [["Martin Ana", "PENDING", "10000", false], ["Petit Léo", "APPROVED", "30000", false]])
    assert.deepEqual(v.employees.map((e) => e.id), ["eA", "eA2"])
    assert.deepEqual((await svc.listAdvances(db, "coB")).rows, [])
  })
})

describe("pré-paie enrichie", () => {
  it("lot éteint : calcul d'origine à l'identique (résumé du jour, aucun champ ajouté, acompte en attente ignoré)", async () => {
    flags(false)
    const v = await getPeriodView(db, "coA", nov)
    assert.ok(v)
    assert.deepEqual([lineOf(v.lines, "eA").workedMinutes, lineOf(v.lines, "eA").workedDays], [2280, 5])
    assert.deepEqual([lineOf(v.lines, "eA2").workedMinutes, lineOf(v.lines, "eA2").workedDays], [540, 1], "résumé du jour : 8 h–17 h, pause comprise")
    for (const l of v.lines) { assert.equal(l.hours, undefined); assert.equal(l.advanceCents, undefined) }
    assert.deepEqual(v.anomalies, [])
  })
  it("lot allumé : heures normales, supplémentaires (semaine à cheval comprise), nuit ; allers-retours du pointage ; acomptes", async () => {
    flags(true)
    const v = await getPeriodView(db, "coA", nov)
    assert.ok(v)
    const ana = lineOf(v.lines, "eA"), leo = lineOf(v.lines, "eA2")
    assert.deepEqual([ana.workedMinutes, ana.workedDays], [2280, 5], "les heures d'octobre ne sont pas des heures de novembre")
    assert.deepEqual(ana.hours, { normalMinutes: 1680, overtime25Minutes: 480, overtime50Minutes: 120, nightMinutes: 360, complementaryMinutes: 0, holidayMinutes: 0 })
    assert.deepEqual([leo.workedMinutes, leo.workedDays], [480, 1], "deux allers-retours : pause de midi exclue, un seul jour")
    assert.deepEqual(leo.hours, { normalMinutes: 480, overtime25Minutes: 0, overtime50Minutes: 0, nightMinutes: 0, complementaryMinutes: 0, holidayMinutes: 0 })
    assert.deepEqual([ana.advanceCents, leo.advanceCents], ["0", "30000"], "seul l'acompte accordé est retenu")
    assert.deepEqual(v.anomalies, [{ code: "PENDING_ADVANCE", employeeId: "eA", day: "2026-11-01", blocking: true }])
    const other = await prepay.computePeriod(db, "coB", { id: "x", year: 2026, month: 11 })
    assert.deepEqual(other.lines.map((l) => [l.employeeId, l.workedMinutes, l.advanceCents]), [["eB", 600, "0"]], "aucune donnée d'une autre société")
  })
  it("clôture refusée tant qu'un acompte attend ; acceptée après décision ; instantané figé avec le détail", async () => {
    refused(await prepay.closePeriod(db, A, nov, NOW), PREPAY_ERRORS.blocking(1))
    ok(await svc.decideAdvance(db, A, pending, "REJECTED", NOW))
    const { sha256 } = ok(await prepay.closePeriod(db, A, nov, NOW))
    const p = await db.payrollPeriod.findUniqueOrThrow({ where: { id: nov } })
    const snap = readSnapshot(p.snapshot)
    assert.ok(snap && prepay.snapshotSha256(snap) === sha256 && p.snapshotSha256 === sha256)
    assert.deepEqual(lineOf(snap.lines, "eA").hours, { normalMinutes: 1680, overtime25Minutes: 480, overtime50Minutes: 120, nightMinutes: 360, complementaryMinutes: 0, holidayMinutes: 0 })
    assert.equal(lineOf(snap.lines, "eA2").advanceCents, "30000")
  })
  it("mois clôturé : acomptes figés (création, décision, suppression refusées) ; les autres mois restent libres", async () => {
    refused(await svc.createAdvance(db, A, "eA", { month: "2026-11", amount: "10", note: "" }), PAYROLL_DETAIL_ERRORS.closed)
    refused(await svc.deleteAdvance(db, A, granted), PAYROLL_DETAIL_ERRORS.closed)
    refused(await svc.deleteAdvance(db, A, pending), PAYROLL_DETAIL_ERRORS.closed)
    assert.equal(await db.salaryAdvance.count({ where: { companyId: "coA", year: 2026, month: 11 } }), 2)
    assert.ok((await svc.listAdvances(db, "coA")).rows.every((r) => r.locked))
    const december = ok(await svc.createAdvance(db, A, "eA", { month: "2026-12", amount: "50", note: "" })).id
    ok(await svc.decideAdvance(db, A, december, "APPROVED", NOW))
    ok(await svc.deleteAdvance(db, A, december))
  })
  it("période clôturée relue depuis l'instantané, même si le lot est éteint ensuite ou les données changent", async () => {
    await db.$executeRawUnsafe(`INSERT INTO timeclocks(id,"employeeId","companyId",date,"checkInAt","checkOutAt","updatedAt") VALUES ('late','eA','coA','2026-11-20','2026-11-20T07:00:00Z','2026-11-20T15:00:00Z',now())`)
    flags(false)
    const v = await getPeriodView(db, "coA", nov)
    assert.ok(v && v.intact && !v.provisional)
    assert.equal(lineOf(v.lines, "eA").workedMinutes, 2280)
    assert.ok(lineOf(v.lines, "eA").hours)
    flags(true)
  })
})

describe("réglages et export", () => {
  it("codes : enregistrés, modifiés, effacés ; forme refusée en bloc ; éléments inconnus ignorés", async () => {
    assert.deepEqual(ok(await svc.saveExportCodes(db, A, { NORMAL_HOURS: "HN", OVERTIME_25: "HS25", OVERTIME_50: "HS50", NIGHT_HOURS: "", ADVANCE: "ACPT", SALARY: "X" })), { set: 4 })
    refused(await svc.saveExportCodes(db, A, { NORMAL_HOURS: "H N", BONUS: "PR" }), PAYROLL_DETAIL_ERRORS.exportCode)
    ok(await svc.saveExportCodes(db, A, { NORMAL_HOURS: "H100", ADVANCE: "" }))
    assert.deepEqual((await svc.getExportSettings(db, "coA")).codes, { NORMAL_HOURS: "H100", OVERTIME_25: "HS25", OVERTIME_50: "HS50" })
    assert.deepEqual((await svc.getExportSettings(db, "coB")).codes, {})
  })
  it("matricules : uniques par société, échangeables en un enregistrement ; salarié d'une autre société refusé", async () => {
    assert.deepEqual(ok(await svc.savePayrollNumbers(db, A, { eA: "001", eA2: "002" })), { set: 2 })
    ok(await svc.savePayrollNumbers(db, A, { eA: "002", eA2: "001" }))
    refused(await svc.savePayrollNumbers(db, A, { eA: "7", eA2: "7" }), PAYROLL_DETAIL_ERRORS.duplicateNumber)
    refused(await svc.savePayrollNumbers(db, A, { eA: "7 7" }), PAYROLL_DETAIL_ERRORS.payrollNumber)
    refused(await svc.savePayrollNumbers(db, A, { eB: "9" }), PAYROLL_DETAIL_ERRORS.employee)
    ok(await svc.savePayrollNumbers(db, B, { eB: "001" }))
    ok(await svc.savePayrollNumbers(db, A, { eA: "A-1", eA2: "" }))
    const s = await svc.getExportSettings(db, "coA")
    assert.deepEqual([...s.numbers], [["eA", "A-1"]])
    assert.deepEqual(s.employees, [{ id: "eA", label: "Martin Ana", payrollNumber: "A-1" }, { id: "eA2", label: "Petit Léo", payrollNumber: "" }])
  })
  it("fichier d'export de la période clôturée : lignes réglées seulement, le reste signalé", async () => {
    const v = await getPeriodView(db, "coA", nov), s = await svc.getExportSettings(db, "coA")
    assert.ok(v)
    const out = buildPayrollExport({ year: 2026, month: 11, lines: v.lines, codes: s.codes, numbers: s.numbers })
    assert.deepEqual(out.csv.trim().split("\r\n").slice(1), ["A-1;H100;28,00;01/11/2026;30/11/2026", "A-1;HS25;8,00;01/11/2026;30/11/2026", "A-1;HS50;2,00;01/11/2026;30/11/2026"])
    assert.deepEqual([out.missingNumbers, out.missingCodes], [["Petit Léo"], ["NIGHT_HOURS", "ADVANCE"]])
  })
})

describe("garanties en base", () => {
  const advance = (id: string, cols: string, vals: string) => db.$executeRawUnsafe(`INSERT INTO salary_advances(id,"companyId","employeeId",year,month,"amountCents","createdById","updatedAt"${cols}) VALUES ('${id}','coA','eA',2026,12,1000,'uA',now()${vals})`)
  it("acompte : montant, mois, note et décision bornés ; salarié de la même société", async () => {
    await rejects(db.$executeRawUnsafe(`INSERT INTO salary_advances(id,"companyId","employeeId",year,month,"amountCents","createdById","updatedAt") VALUES ('x1','coA','eA',2026,12,0,'uA',now())`), /salary_advances_amount_bound/)
    await rejects(db.$executeRawUnsafe(`INSERT INTO salary_advances(id,"companyId","employeeId",year,month,"amountCents","createdById","updatedAt") VALUES ('x2','coA','eA',2026,13,10,'uA',now())`), /salary_advances_period_bound/)
    await rejects(advance("x3", `,note`, `,''`), /salary_advances_note_bound/)
    await rejects(advance("x4", `,status`, `,'APPROVED'`), /salary_advances_decision_traced/)
    await rejects(advance("x5", `,"decidedById","decidedAt"`, `,'uA',now()`), /salary_advances_decision_traced/)
    await rejects(db.$executeRawUnsafe(`INSERT INTO salary_advances(id,"companyId","employeeId",year,month,"amountCents","createdById","updatedAt") VALUES ('x6','coB','eA',2026,12,10,'uB',now())`), /salary_advances_employeeId_companyId_fkey/)
  })
  it("réglages : élément connu, forme du code et du matricule, unicité ; un salarié ayant des acomptes ne se supprime pas", async () => {
    await rejects(db.$executeRawUnsafe(`INSERT INTO payroll_export_codes(id,"companyId",element,"exportCode","updatedById","updatedAt") VALUES ('k1','coA','SALARY','X','uA',now())`), /payroll_export_codes_element_known/)
    await rejects(db.$executeRawUnsafe(`INSERT INTO payroll_export_codes(id,"companyId",element,"exportCode","updatedById","updatedAt") VALUES ('k2','coA','BONUS','a;b','uA',now())`), /payroll_export_codes_shape/)
    await rejects(db.$executeRawUnsafe(`INSERT INTO payroll_export_codes(id,"companyId",element,"exportCode","updatedById","updatedAt") VALUES ('k3','coA','NORMAL_HOURS','Z','uA',now())`), /23505[\s\S]*NORMAL_HOURS/)
    await rejects(db.$executeRawUnsafe(`INSERT INTO employee_payroll_numbers("employeeId","companyId","payrollNumber","updatedById","updatedAt") VALUES ('eA2','coA','=1','uA',now())`), /employee_payroll_numbers_shape/)
    await rejects(db.$executeRawUnsafe(`INSERT INTO employee_payroll_numbers("employeeId","companyId","payrollNumber","updatedById","updatedAt") VALUES ('eA2','coA','A-1','uA',now())`), /23505[\s\S]*A-1/)
    await rejects(db.$executeRawUnsafe(`DELETE FROM employees WHERE id = 'eA2'`), /violates foreign key|restrict/i)
  })
})
