/**
 * Heures RH, lot 17 sur une base PostgreSQL JETABLE, jeu SYNTHÉTIQUE : import Excel avec équipe (rejoindre une équipe
 * existante, créer une équipe par la ligne de son chef, refus sans rien créer d'autre).
 * Exécution : TEST_PG_ADMIN_URL=postgresql://postgres@127.0.0.1:5432/postgres \
 *   sh tests/billing/pg/with-disposable-db.sh hr_lot17 npm run test:hr-lot17:pg
 */
import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import { PrismaClient } from "@prisma/client"
import { IMPORT_COLUMNS, planImportTeams, validateImportRows } from "@/lib/hr-hours/comfort.core"
import { companyTeams, importEmployees } from "@/lib/hr-hours/comfort.service"

const db = new PrismaClient()
const A = { companyId: "coA", userId: "uA" }
const HEADER = IMPORT_COLUMNS.map((c) => c.label)
const deps = { hashPassword: async (p: string) => `h(${p.length})`, randomPassword: () => "secret-jamais-affiche" }
const line = (first: string, email: string, team = "", lead = "") => [first, "Test", email, "", "", "", "", "", "", "", team, lead]
/** Même chemin que l'action de confirmation : contrôle des lignes, règle des équipes, puis création. */
async function run(lines: string[][]) {
  const r = validateImportRows(HEADER, lines)
  assert.ok(r.ok)
  const rows = (r as Extract<typeof r, { ok: true }>).value
  const plan = planImportTeams(rows.filter((x) => x.errors.length === 0), await companyTeams(db, "coA"))
  for (const x of rows) { const e = plan.errors.get(x.line); if (e) x.errors.push(e) }
  return importEmployees(db, A, rows, deps)
}
const teamOf = (name: string) => db.team.findFirst({ where: { companyId: "coA", name }, select: { id: true, leaderId: true, members: { where: { leftAt: null }, select: { employee: { select: { firstName: true } } } } } })
const roleOf = (email: string) => db.employee.findFirst({ where: { companyId: "coA", user: { email } }, select: { role: true } }).then((e) => e?.role ?? null)

before(async () => {
  for (const sqlText of [
    `INSERT INTO companies(id,name,slug,"updatedAt") VALUES ('coA','A','a',now()),('coB','B','b',now())`,
    `INSERT INTO users(id,email,password,role,"companyId","updatedAt") VALUES ('uA','a@x.test','x','ADMIN','coA',now()),('uL','l@x.test','x','EMPLOYEE','coA',now()),('uB','b@x.test','x','ADMIN','coB',now())`,
    `INSERT INTO employees(id,"userId","companyId","firstName","lastName",role,active,"createdAt","updatedAt") VALUES
      ('eA','uA','coA','Ana','Admin','ADMIN',true,now(),now()),
      ('eL','uL','coA','Léo','Chef','TEAM_LEADER',true,now(),now()),
      ('eB','uB','coB','Bob','Durand','ADMIN',true,now(),now())`,
    `INSERT INTO teams(id,name,"companyId","leaderId",active,"updatedAt") VALUES ('tN','Équipe Nord','coA','eL',true,now()),('tV','Vieille','coA','eL',false,now()),('tX','Équipe Ouest','coB','eB',true,now())`,
    `INSERT INTO team_members(id,"teamId","employeeId") VALUES ('m1','tN','eL')`,
  ]) await db.$executeRawUnsafe(sqlText)
})
after(async () => { await db.$disconnect() })

describe("import avec équipe", () => {
  it("équipe existante rejointe (casse et accents ignorés) ; son chef inchangé", async () => {
    const out = await run([line("Mia", "mia@exemple.fr", "equipe nord")])
    assert.deepEqual(out.map((o) => [o.status, o.message]), [["CREATED", "Créé, membre de l'équipe « Équipe Nord »"]])
    const t = await teamOf("Équipe Nord")
    assert.deepEqual([t?.leaderId, t?.members.map((m) => m.employee.firstName).sort()], ["eL", ["Léo", "Mia"]])
    assert.equal(await roleOf("mia@exemple.fr"), "EMPLOYEE")
  })
  it("équipe nouvelle : la ligne du chef la crée, même placée après ses membres ; rôle chef d'équipe", async () => {
    const out = await run([line("Noé", "noe@exemple.fr", "Est"), line("Inès", "ines@exemple.fr", "Est", "oui"), line("Tom", "tom@exemple.fr", "EST")])
    assert.deepEqual(out.map((o) => [o.line, o.status, o.message]), [
      [2, "CREATED", "Créé, membre de l'équipe « Est »"],
      [3, "CREATED", "Créé, chef de l'équipe « Est »"],
      [4, "CREATED", "Créé, membre de l'équipe « Est »"],
    ])
    const t = await teamOf("Est"), ines = await db.employee.findFirst({ where: { companyId: "coA", user: { email: "ines@exemple.fr" } }, select: { id: true } })
    assert.deepEqual([t?.leaderId, t?.members.map((m) => m.employee.firstName).sort()], [ines?.id, ["Inès", "Noé", "Tom"]])
    assert.deepEqual([await roleOf("ines@exemple.fr"), await roleOf("noe@exemple.fr")], ["TEAM_LEADER", "EMPLOYEE"])
    const log = await db.historyLog.findMany({ where: { companyId: "coA", entityType: "Team", entityId: t?.id }, select: { action: true } })
    assert.deepEqual(log.map((l: { action: string }) => l.action), ["CREATED"])
  })
  it("refus sans rien créer : chef d'une équipe existante, équipe archivée, équipe inconnue, équipe d'une autre société", async () => {
    const before = await db.employee.count({ where: { companyId: "coA" } }), teams = await db.team.count()
    const out = await run([line("Zed", "zed@exemple.fr", "Équipe Nord", "oui"), line("Val", "val@exemple.fr", "Vieille"), line("Kim", "kim@exemple.fr", "Inconnue"), line("Lou", "lou@exemple.fr", "Équipe Ouest")])
    assert.deepEqual(out.map((o) => o.status), ["SKIPPED", "SKIPPED", "SKIPPED", "SKIPPED"])
    assert.match(out[0].message, /a déjà un chef/)
    assert.match(out[1].message, /archivée/)
    assert.match(out[2].message, /n'existe pas/)
    assert.match(out[3].message, /n'existe pas/)
    assert.deepEqual([await db.employee.count({ where: { companyId: "coA" } }), await db.team.count()], [before, teams])
  })
  it("équipe créée entre l'aperçu et la création : la ligne entière est annulée (fiche comprise)", async () => {
    const r = validateImportRows(HEADER, [line("Max", "max@exemple.fr", "Sud", "oui")])
    assert.ok(r.ok)
    const rows = (r as Extract<typeof r, { ok: true }>).value
    await db.$executeRawUnsafe(`INSERT INTO teams(id,name,"companyId","leaderId",active,"updatedAt") VALUES ('tS','Sud','coA','eL',true,now())`)
    const out = await importEmployees(db, A, rows, deps)
    assert.deepEqual([out[0].status, out[0].message], ["FAILED", "Équipe : « Sud » a déjà un chef ; il se change depuis Équipes"])
    assert.equal(await db.employee.count({ where: { companyId: "coA", user: { email: "max@exemple.fr" } } }), 0)
  })
  it("chef dont la ligne échoue : ses membres sont refusés, sans équipe à moitié créée", async () => {
    const out = await run([line("Ana", "a@x.test", "Centre", "oui"), line("Eva", "eva@exemple.fr", "Centre")])
    assert.equal(out[0].status, "SKIPPED", "e-mail déjà dans l'entreprise")
    assert.deepEqual([out[1].status, await db.team.count({ where: { name: "Centre" } })], ["FAILED", 0])
    assert.match(out[1].message, /introuvable|n'existe pas/)
  })
})
