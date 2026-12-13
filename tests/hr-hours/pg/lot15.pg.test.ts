/**
 * Heures RH, lot 15 sur une base PostgreSQL JETABLE, jeu SYNTHÉTIQUE : heures travaillées un jour férié dans la
 * pré-paie (résumés du jour et badgeages), dans l'export pour le logiciel de paie, et élément accepté en base.
 * Exécution : TEST_PG_ADMIN_URL=postgresql://postgres@127.0.0.1:5432/postgres \
 *   sh tests/billing/pg/with-disposable-db.sh hr_lot15 npm run test:hr-lot15:pg
 */
import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import { PrismaClient } from "@prisma/client"
import { punchFromPhone } from "@/lib/hr-hours/attendance.service"
import * as prepay from "@/lib/payroll-prep/prepay.service"
import { getPeriodView } from "@/lib/payroll-prep/queries"
import { buildPayrollExport } from "@/lib/payroll-prep/payroll-detail.core"
import * as svc from "@/lib/payroll-prep/payroll-detail.service"

const db = new PrismaClient()
const A = { companyId: "coA", userId: "uA" }
const B = { companyId: "coB", userId: "uB" }
const NOW = new Date("2026-06-03T09:00:00Z")
const ok = <T>(r: { ok: true; value: T } | { ok: false; error: string }): T => { assert.ok(r.ok, r.ok ? "" : r.error); return (r as { ok: true; value: T }).value }
const flags = (on: boolean) => { for (const k of ["HR_HOURS_ENABLED", "HR_ATTENDANCE_ENABLED", "HR_PAYROLL_ENABLED"]) { if (on) process.env[k] = "true"; else delete process.env[k] } }
type Hours = { normalMinutes: number; overtime25Minutes: number; overtime50Minutes: number; nightMinutes: number; complementaryMinutes?: number; holidayMinutes?: number }
const hoursOf = (lines: { employeeId: string }[], id: string) => (lines.find((l) => l.employeeId === id) as never as { hours?: Hours }).hours
let may = "", mayB = ""

before(async () => {
  for (const sqlText of [
    `INSERT INTO companies(id,name,slug,"updatedAt") VALUES ('coA','A','a',now()),('coB','B','b',now())`,
    `INSERT INTO users(id,email,password,"updatedAt") VALUES ('uA','a@x.test','x',now()),('uL','l@x.test','x',now()),('uZ','z@x.test','x',now()),('uB','b@x.test','x',now())`,
    `INSERT INTO employees(id,"userId","companyId","firstName","lastName",role,active,"updatedAt") VALUES ('eA','uA','coA','Ana','Martin','ADMIN',true,now()),('eL','uL','coA','Léo','Petit','EMPLOYEE',true,now()),('eZ','uZ','coA','Zoé','Roux','EMPLOYEE',true,now()),('eB','uB','coB','Bob','Durand','ADMIN',true,now())`,
    `INSERT INTO employee_contracts(id,"companyId","employeeId",type,"startDate","weeklyMinutes","createdById","updatedAt") VALUES ('c1','coA','eA','CDI','2026-01-01',2100,'uA',now()),('c2','coA','eL','CDI','2026-01-01',2100,'uA',now())`,
    // Ana, résumés du jour : vendredi 1er mai (férié) 8 h, lundi 4 mai 7 h, jeudi 14 mai (Ascension) 4 h.
    // Zoé : lundi 4 mai seulement, aucun jour férié. Bob (autre société) : vendredi 8 mai (férié) 10 h.
    `INSERT INTO timeclocks(id,"employeeId","companyId",date,"checkInAt","checkOutAt","updatedAt") VALUES
      ('a1','eA','coA','2026-05-01','2026-05-01T06:00:00Z','2026-05-01T14:00:00Z',now()),
      ('a2','eA','coA','2026-05-04','2026-05-04T06:00:00Z','2026-05-04T13:00:00Z',now()),
      ('a3','eA','coA','2026-05-14','2026-05-14T06:00:00Z','2026-05-14T10:00:00Z',now()),
      ('z1','eZ','coA','2026-05-04','2026-05-04T06:00:00Z','2026-05-04T14:00:00Z',now()),
      ('b1','eB','coB','2026-05-08','2026-05-08T06:00:00Z','2026-05-08T16:00:00Z',now())`,
  ]) await db.$executeRawUnsafe(sqlText)
  // Léo badge au téléphone le vendredi 8 mai (férié) : 8 h–12 h puis 13 h–16 h 30 (heure de Paris), soit 7 h 30.
  for (const iso of ["2026-05-08T06:00:00Z", "2026-05-08T10:00:00Z", "2026-05-08T11:00:00Z", "2026-05-08T14:30:00Z"]) ok(await punchFromPhone(db, { companyId: "coA", employeeId: "eL", position: null }, new Date(iso)))
  flags(true)
  may = ok(await prepay.openPeriod(db, A, 2026, 5, NOW)).id
  mayB = ok(await prepay.openPeriod(db, B, 2026, 5, NOW)).id
})
after(async () => { flags(false); await db.$disconnect() })

describe("pré-paie : heures d'un jour férié", () => {
  it("résumés du jour : deux jours fériés travaillés additionnés, sans rien retirer aux heures normales", async () => {
    const v = await getPeriodView(db, "coA", may)
    assert.ok(v)
    assert.deepEqual(hoursOf(v.lines, "eA"), { normalMinutes: 1140, overtime25Minutes: 0, overtime50Minutes: 0, nightMinutes: 0, complementaryMinutes: 0, holidayMinutes: 720 })
  })
  it("badgeages : les allers-retours du jour férié s'additionnent ; salarié sans jour férié : zéro", async () => {
    const v = await getPeriodView(db, "coA", may)
    assert.ok(v)
    assert.equal(hoursOf(v.lines, "eL")?.holidayMinutes, 450)
    assert.equal(hoursOf(v.lines, "eZ")?.holidayMinutes ?? 0, 0)
  })
  it("isolation : chaque société ne voit que ses propres heures", async () => {
    const v = await getPeriodView(db, "coB", mayB)
    assert.ok(v)
    assert.deepEqual(v.lines.map((l) => l.employeeId), ["eB"])
    assert.equal(hoursOf(v.lines, "eB")?.holidayMinutes, 600)
    assert.equal(await getPeriodView(db, "coB", may), null)
  })
})

describe("export pour le logiciel de paie", () => {
  it("sans code pour l'élément : rien d'exporté pour lui, et il est signalé", async () => {
    ok(await svc.saveExportCodes(db, A, { NORMAL_HOURS: "HN" }))
    ok(await svc.savePayrollNumbers(db, A, { eA: "001", eL: "002", eZ: "003" }))
    const v = await getPeriodView(db, "coA", may), s = await svc.getExportSettings(db, "coA")
    assert.ok(v)
    const out = buildPayrollExport({ year: 2026, month: 5, lines: v.lines, codes: s.codes, numbers: s.numbers })
    assert.deepEqual(out.missingCodes, ["HOLIDAY_HOURS"])
    assert.ok(out.csv.split("\r\n").slice(1).filter(Boolean).every((l) => l.split(";")[1] === "HN"))
  })
  it("code enregistré par le service (accepté en base) : une ligne par salarié ayant travaillé un jour férié", async () => {
    assert.deepEqual(ok(await svc.saveExportCodes(db, A, { HOLIDAY_HOURS: "JF01" })), { set: 1 })
    assert.equal((await svc.getExportSettings(db, "coA")).codes.HOLIDAY_HOURS, "JF01")
    assert.deepEqual((await svc.getExportSettings(db, "coB")).codes, {})
    const v = await getPeriodView(db, "coA", may), s = await svc.getExportSettings(db, "coA")
    assert.ok(v)
    const out = buildPayrollExport({ year: 2026, month: 5, lines: v.lines, codes: s.codes, numbers: s.numbers })
    assert.deepEqual(out.csv.trim().split("\r\n").slice(1).filter((l) => l.includes(";JF01;")).sort(), ["001;JF01;12,00;01/05/2026;31/05/2026", "002;JF01;7,50;01/05/2026;31/05/2026"])
    assert.deepEqual(out.missingCodes, [])
  })
})

describe("garanties en base", () => {
  it("la liste fermée accepte le nouvel élément et les anciens ; une valeur hors liste reste refusée", async () => {
    await db.$executeRawUnsafe(`INSERT INTO payroll_export_codes(id,"companyId",element,"exportCode","updatedById","updatedAt") VALUES ('k1','coB','HOLIDAY_HOURS','JF','uB',now()),('k2','coB','NIGHT_HOURS','HN2','uB',now()),('k3','coB','COMPLEMENTARY_HOURS','HC','uB',now())`)
    await assert.rejects(db.$executeRawUnsafe(`INSERT INTO payroll_export_codes(id,"companyId",element,"exportCode","updatedById","updatedAt") VALUES ('k4','coB','SUNDAY_HOURS','X','uB',now())`), /payroll_export_codes_element_known/)
    await assert.rejects(db.$executeRawUnsafe(`INSERT INTO payroll_export_codes(id,"companyId",element,"exportCode","updatedById","updatedAt") VALUES ('k5','coB','HOLIDAY_HOURS','JF2','uB',now())`), /23505/)
  })
  it("clôture : les heures d'un jour férié sont figées avec la période", async () => {
    ok(await prepay.closePeriod(db, A, may, NOW))
    assert.equal((await db.payrollPeriod.findUniqueOrThrow({ where: { id: may }, select: { status: true } })).status, "CLOSED")
    const v = await getPeriodView(db, "coA", may)
    assert.equal(hoursOf(v?.lines ?? [], "eA")?.holidayMinutes, 720)
  })
})
