/**
 * Heures RH, lot 12 sur une base PostgreSQL JETABLE, jeu SYNTHÉTIQUE : planning filtré par service, heures d'un jour
 * férié dans le rapport, import Excel avec contrat (créé avec la fiche, ou ligne entière annulée).
 * Exécution : TEST_PG_ADMIN_URL=postgresql://postgres@127.0.0.1:5432/postgres \
 *   sh tests/billing/pg/with-disposable-db.sh hr_lot12 npm run test:hr-lot12:pg
 */
import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import { PrismaClient } from "@prisma/client"
import { IMPORT_COLUMNS, validateImportRows } from "@/lib/hr-hours/comfort.core"
import { importEmployees } from "@/lib/hr-hours/comfort.service"
import { getHoursReport, getWeekView } from "@/lib/hr-hours/hr-hours.service"

const db = new PrismaClient()
const A = { companyId: "coA", userId: "uA" }
const day = (s: string) => new Date(`${s}T00:00:00Z`)
const HEADER = IMPORT_COLUMNS.map((c) => c.label)
const deps = { hashPassword: async (p: string) => `h(${p.length})`, randomPassword: () => "secret-jamais-affiche" }
const rowsOf = (lines: string[][]) => { const r = validateImportRows(HEADER, lines); assert.ok(r.ok); return (r as Extract<typeof r, { ok: true }>).value }

before(async () => {
  for (const sqlText of [
    `INSERT INTO companies(id,name,slug,"updatedAt") VALUES ('coA','A','a',now()),('coB','B','b',now())`,
    `INSERT INTO users(id,email,password,role,"companyId","updatedAt") VALUES ('uA','a@x.test','x','ADMIN','coA',now()),('uL','l@x.test','x','EMPLOYEE','coA',now()),('uZ','z@x.test','x','EMPLOYEE','coA',now()),('uO','o@x.test','x','EMPLOYEE','coA',now()),('uB','b@x.test','x','ADMIN','coB',now())`,
    `INSERT INTO employees(id,"userId","companyId","firstName","lastName",role,active,"createdAt","updatedAt") VALUES
      ('eL','uL','coA','Léo','Petit','EMPLOYEE',true,now(),now()),
      ('eZ','uZ','coA','Zoé','Roux','EMPLOYEE',true,now(),now()),
      ('eO','uO','coA','Old','Parti','EMPLOYEE',false,now(),now()),
      ('eB','uB','coB','Bob','Durand','ADMIN',true,now(),now())`,
    `INSERT INTO employee_contracts(id,"companyId","employeeId",type,"startDate","endDate","weeklyMinutes","createdById","updatedAt") VALUES ('cO','coA','eO','CDI','2025-01-01',NULL,2100,'uA',now())`,
    `INSERT INTO hr_departments(id,"companyId",name,"createdById","updatedAt") VALUES ('depA','coA','Atelier','uA',now()),('depB','coB','Bureau','uB',now())`,
    `INSERT INTO employee_departments("employeeId","companyId","departmentId","assignedById") VALUES ('eL','coA','depA','uA')`,
  ]) await db.$executeRawUnsafe(sqlText)
  // Semaine du lundi 9 novembre 2026 (heure d'hiver) ; mercredi 11 = Armistice.
  const shift = (employeeId: string, d: string, hours: number) => db.workShift.create({ data: { companyId: "coA", employeeId, startAt: new Date(`${d}T07:00:00Z`), endAt: new Date(new Date(`${d}T07:00:00Z`).getTime() + hours * 3_600_000), breakMinutes: 0, createdById: "uA" } })
  await shift("eL", "2026-11-10", 8); await shift("eL", "2026-11-11", 6); await shift("eZ", "2026-11-11", 7); await shift("eZ", "2026-11-12", 8)
})
after(async () => { await db.$disconnect() })

describe("planning filtré par service", () => {
  const monday = day("2026-11-09")
  it("sans filtre : toute l'équipe active et tous ses créneaux", async () => {
    const v = await getWeekView(db, "coA", monday)
    assert.deepEqual([v.employees.map((e) => e.id).sort(), v.shifts.length], [["eL", "eZ"], 4])
  })
  it("service choisi : ses salariés et leurs créneaux seulement", async () => {
    const v = await getWeekView(db, "coA", monday, { departmentId: "depA" })
    assert.deepEqual([v.employees.map((e) => e.id), v.shifts.map((s) => s.employeeId), v.shifts.length], [["eL"], ["eL", "eL"], 2])
  })
  it("service d'une autre société ou inconnu : personne, aucun créneau", async () => {
    for (const departmentId of ["depB", "inconnu"]) {
      const v = await getWeekView(db, "coA", monday, { departmentId })
      assert.deepEqual([v.employees, v.shifts], [[], []])
    }
  })
})

describe("rapport d'heures : jour férié", () => {
  it("heures des créneaux du 11 novembre, par salarié ; déjà dans le total prévu", async () => {
    const { rows } = await getHoursReport(db, "coA", day("2026-11-01"), day("2026-11-30"))
    const of = (id: string) => rows.find((r) => r.employee.id === id)
    assert.deepEqual([of("eL")?.plannedMinutes, of("eL")?.holidayMinutes], [840, 360])
    assert.deepEqual([of("eZ")?.plannedMinutes, of("eZ")?.holidayMinutes], [900, 420])
  })
  it("mois sans jour férié travaillé : zéro", async () => {
    const { rows } = await getHoursReport(db, "coA", day("2026-10-01"), day("2026-10-31"))
    assert.ok(rows.every((r) => r.holidayMinutes === 0))
  })
})

describe("import Excel avec contrat", () => {
  it("contrat créé avec la fiche, à la date d'embauche ; ligne sans contrat inchangée ; journal sans nom", async () => {
    const out = await importEmployees(db, A, rowsOf([
      ["Nina", "Lemoine", "nina@x.test", "Serveuse", "", "02/11/2026", "CDD", "17,5", "30/04/2027", "12,50"],
      ["Paul", "Sans", "paul@x.test", "", "", "", "", "", "", ""],
    ]), deps)
    assert.deepEqual(out.map((o) => [o.email, o.status, o.message]), [["nina@x.test", "CREATED", "Créé avec son contrat"], ["paul@x.test", "CREATED", "Créé"]])
    const nina = await db.employee.findFirstOrThrow({ where: { companyId: "coA", user: { email: "nina@x.test" } }, select: { id: true } })
    const contracts = await db.employeeContract.findMany({ where: { employeeId: nina.id } })
    assert.equal(contracts.length, 1)
    const c = contracts[0]
    assert.deepEqual([c.companyId, c.type, c.startDate.toISOString().slice(0, 10), c.endDate?.toISOString().slice(0, 10), c.weeklyMinutes, c.hourlyRateCents, c.monthlyBaseCents, c.createdById], ["coA", "CDD", "2026-11-02", "2027-04-30", 1050, 1250, null, "uA"])
    const log = await db.historyLog.findMany({ where: { entityType: "EmployeeContract", entityId: c.id }, select: { action: true, detail: true, companyId: true, actorId: true } })
    assert.deepEqual(log, [{ action: "CREATED", detail: "Contrat créé par import Excel", companyId: "coA", actorId: "uA" }])
    const paul = await db.employee.findFirstOrThrow({ where: { companyId: "coA", user: { email: "paul@x.test" } }, select: { id: true } })
    assert.equal(await db.employeeContract.count({ where: { employeeId: paul.id } }), 0)
  })
  it("fiche réactivée qui a déjà un contrat sur la période : ligne refusée en entier, la fiche reste inactive", async () => {
    const out = await importEmployees(db, A, rowsOf([["Old", "Parti", "o@x.test", "", "", "01/12/2026", "CDI", "35", "", ""]]), deps)
    assert.deepEqual(out.map((o) => [o.status, o.message]), [["FAILED", "Contrat : un contrat existe déjà sur cette période pour ce salarié."]])
    assert.equal((await db.employee.findUniqueOrThrow({ where: { id: "eO" } })).active, false)
    assert.equal(await db.employeeContract.count({ where: { employeeId: "eO" } }), 1)
  })
  it("une ligne refusée n'empêche pas les suivantes ; rien n'est créé dans une autre société", async () => {
    const out = await importEmployees(db, A, rowsOf([
      ["Old", "Parti", "o@x.test", "", "", "01/12/2026", "CDI", "35", "", ""],
      ["Rita", "Neuve", "rita@x.test", "", "", "01/12/2026", "CDI", "39", "", ""],
    ]), deps)
    assert.deepEqual(out.map((o) => o.status), ["FAILED", "CREATED"])
    assert.equal(await db.employeeContract.count({ where: { companyId: "coB" } }), 0)
    assert.equal(await db.employeeContract.count({ where: { companyId: "coA", weeklyMinutes: 2340 } }), 1)
  })
})
