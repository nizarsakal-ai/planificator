/**
 * Heures RH, lot 1 : contrôles statiques (migration additive, gardes, menu, retour des formulaires, classeur Excel).
 * Données synthétiques uniquement, aucune base.
 */
import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
import { describe, it } from "node:test"
import ExcelJS from "exceljs"
import { adresseApresSucces, retour } from "@/lib/actions/retour-action"
import { HR_HOURS_NAV_ITEM, getActiveNavHref, getNavItems, withHrHoursNavItem } from "@/lib/navigation/nav-config"
import { navCategoryOf } from "@/lib/navigation/nav-categories"
import { withModuleAccessNavItems } from "@/lib/access/module-nav"
import { moduleByKey } from "@/lib/access/module-catalog"
import { buildHoursReport, parseDay, planShift } from "@/lib/hr-hours/hr-hours.core"
import { hoursReportWorkbook, safeCell } from "@/lib/hr-hours/hours-report-xlsx"

const MIGRATION_DIR = "20261208090000_hr_hours_contracts_shifts"
const sql = readFileSync(`prisma/migrations/${MIGRATION_DIR}/migration.sql`, "utf8")
const read = (f: string) => readFileSync(f, "utf8")
const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n")
const NEW_TABLES = ["employee_contracts", "work_shifts"]

describe("migration des heures RH", () => {
  it("migration présente ; additive : seules les deux tables neuves sont touchées, aucune donnée lue ni écrite", () => {
    const dirs = readdirSync("prisma/migrations").filter((d) => /^\d{14}_/.test(d)).sort()
    assert.ok(dirs.includes(MIGRATION_DIR))
    const body = sql.split("\n").filter((l) => !l.startsWith("--")).join("\n")
    assert.doesNotMatch(body, /\bDROP\b|ALTER TYPE|\bTRUNCATE\b|\bINSERT\b/i)
    assert.doesNotMatch(body.replace(/ON (?:DELETE|UPDATE) (?:RESTRICT|CASCADE)/g, ""), /\bUPDATE\b|\bDELETE\b/i)
    for (const m of body.matchAll(/(?:ALTER TABLE|CREATE TABLE|ON) "([a-z_]+)"/g)) assert.ok(NEW_TABLES.includes(m[1]), m[1])
    assert.deepEqual([...body.matchAll(/CREATE TABLE "([a-z_]+)"/g)].map((m) => m[1]), NEW_TABLES)
  })
  it("clés composées vers la fiche salarié de la même société, sans cascade ; bornes en base", () => {
    for (const t of NEW_TABLES) assert.match(sql, new RegExp(`"${t}_employeeId_companyId_fkey"\\s+FOREIGN KEY \\("employeeId", "companyId"\\) REFERENCES "employees"\\("id", "companyId"\\)\\s+ON DELETE RESTRICT`), t)
    assert.doesNotMatch(sql, /ON DELETE CASCADE/)
    for (const c of ["employee_contracts_dates_order", "employee_contracts_weekly_bound", "work_shifts_order", "work_shifts_max_length", "work_shifts_break_bound"]) assert.ok(sql.includes(c), c)
  })
  it("schéma Prisma : mêmes tables, relations inverses seulement sur Employee", () => {
    const schema = read("prisma/schema.prisma")
    for (const t of NEW_TABLES) assert.ok(schema.includes(`@@map("${t}")`), t)
    const lot = schema.split("// Heures RH, lot 1 (08/12/2026)")[1]
    assert.doesNotMatch(lot, /onDelete: Cascade/)
    assert.doesNotMatch(lot.replace(/\/\/.*$/gm, ""), /cotisation|salaireBrut|grossSalary|netSalary|payslip/i, "aucun modèle de paie")
  })
})

describe("gardes", () => {
  it("Mon planning : les horaires du salarié passent par le drapeau, la société et la fiche de la session", () => {
    const src = code(read("src/app/(dashboard)/planning/moi/page.tsx"))
    assert.match(src, /isHrHoursEnabled\(\) \? await listMyUpcomingShifts\(prisma, session\.user\.companyId!, employee\.id, new Date\(\)\) : \[\]/)
    assert.match(src, /\{isHrHoursEnabled\(\) && \(\s*<section className="space-y-3" aria-labelledby="mes-horaires">/)
    const svc = code(read("src/lib/hr-hours/hr-hours.service.ts"))
    assert.match(svc, /export async function listMyUpcomingShifts[\s\S]*?where: \{ companyId, employeeId, status: "PUBLISHED", endAt: \{ gt: now \}/)
  })
  const pages = [
    "src/app/(dashboard)/planning-horaire/page.tsx", "src/app/(dashboard)/planning-horaire/semaine/[lundi]/page.tsx",
    "src/app/(dashboard)/planning-horaire/contrats/page.tsx", "src/app/(dashboard)/planning-horaire/rapport/page.tsx",
    "src/app/(dashboard)/planning-horaire/rapport/[mois]/page.tsx",
  ]
  it("chaque page appelle sa garde AVANT toute lecture et rend le refus sur place", () => {
    for (const p of pages) {
      const src = code(read(p))
      const guard = src.indexOf("await hrHoursPageAccess()")
      assert.ok(guard > 0, p)
      assert.match(src, /if \(!ctx\) return <AdminOnlyNotice \/>/, p)
      for (const later of ["prisma", "await searchParams", "await params"]) {
        const at = src.indexOf(later, src.indexOf("export default"))
        assert.ok(at < 0 || at > guard, `${p} : ${later} après la garde`)
      }
    }
  })
  it("export et actions : garde serveur, société de la session, aucun identifiant de société lu du client", () => {
    const route = code(read("src/app/(dashboard)/planning-horaire/rapport/[mois]/export/route.ts"))
    assert.ok(route.indexOf("await resolveHrHoursAccess()") < route.indexOf("await params"))
    assert.match(route, /access\.context\.companyId/)
    const actions = code(read("src/lib/actions/hr-hours.actions.ts"))
    assert.equal((actions.match(/export async function \w+Action/g) ?? []).length, (actions.match(/return (?:avecService\(await )?run\(async \(ctx\)/g) ?? []).length, "chaque action passe par run()")
    assert.match(actions, /result = await fn\(await requireHrHoursAdmin\(\)\)/)
    for (const f of ["src/lib/actions/hr-hours.actions.ts", "src/components/hr-hours/WeekPlanningView.tsx", "src/app/(dashboard)/planning-horaire/contrats/page.tsx"]) assert.doesNotMatch(code(read(f)), /name="companyId"|"companyId"\)/, f)
    const service = code(read("src/lib/hr-hours/hr-hours.service.ts"))
    for (const m of service.matchAll(/\.(?:findMany|findFirst|count|updateMany|deleteMany)\(\{\s*where: \{([^\n]*)/g)) assert.match(m[1], /companyId/, m[0].slice(0, 80))
  })
})

describe("menu et retour des formulaires", () => {
  it("entrée « Planning horaire » : seulement si visible, dans Planning, sans capter « /planning »", () => {
    const base = getNavItems("ADMIN")
    assert.deepEqual(withHrHoursNavItem(base, false), base)
    for (const v of ["true", 1, null, undefined]) assert.deepEqual(withHrHoursNavItem(base, v as unknown as boolean), base, String(v))
    const on = withHrHoursNavItem(base, true)
    assert.equal(on.length, base.length + 1)
    assert.deepEqual(withHrHoursNavItem(on, true), on, "sans doublon")
    assert.equal(navCategoryOf(HR_HOURS_NAV_ITEM.href), "rh") // 19/12/2026 : contrats, échéances et congés rejoignent Équipes & RH
    assert.equal(getActiveNavHref(on, "/planning-horaire/semaine/2026-12-07"), "/planning-horaire")
    assert.equal(getActiveNavHref(on, "/planning"), "/planning")
    assert.equal(getActiveNavHref(on, "/planning/gantt") === "/planning-horaire", false)
  })
  it("catalogue des modules : clé « planning-horaire », affichée par le mécanisme des modules cochés", () => {
    assert.deepEqual(moduleByKey("planning-horaire")?.routes, ["/planning-horaire"])
    const menu = withModuleAccessNavItems(getNavItems("ADMIN"), ["planning-horaire"])
    assert.ok(menu.some((i) => i.href === "/planning-horaire"))
    assert.equal(withModuleAccessNavItems(getNavItems("ADMIN"), []).some((i) => i.href === "/planning-horaire"), false)
    const layout = code(read("src/app/(dashboard)/layout.tsx"))
    assert.match(layout, /const hrHoursNavVisible = isHrHoursEnabled\(\) && \(role === "ADMIN" \|\| role === "SUPER_ADMIN"\) && !!companyId/)
    assert.match(layout, /: hrHoursNavVisible \? \["planning-horaire"\] : \[\]/)
    for (const f of ["src/components/layout/Sidebar.tsx", "src/components/layout/MobileNav.tsx"]) assert.doesNotMatch(code(read(f)), /HR_HOURS_ENABLED|hr-hours-feature-flag/, `${f} : aucun drapeau lu côté client`)
  })
  it("après un succès : pages du module rouvertes, semaine du créneau ouverte ; rapport, export et adresses voisines refusés", () => {
    const ok = retour(true, "Fait.")
    for (const p of ["/planning-horaire", "/planning-horaire/contrats", "/planning-horaire/semaine/2026-12-07"]) assert.equal(adresseApresSucces(ok, p), `${p}?ok=Fait.`, p)
    for (const p of ["/planning-horaire/rapport", "/planning-horaire/rapport/2026-12", "/planning-horaire/rapport/2026-12/export", "/planning-horaire/semaine/x", "/planning-horaires", "/planning"]) assert.equal(adresseApresSucces(ok, p), null, p)
    assert.equal(adresseApresSucces(retour(true, "Fait.", "/planning-horaire/semaine/2026-12-14"), "/planning-horaire"), "/planning-horaire/semaine/2026-12-14?ok=Fait.")
    for (const cible of ["/planning-horaire", "/planning-horaire/contrats", "https://exemple.test/planning-horaire/semaine/2026-12-14", "/planning-horaire/semaine/2026-12-14/export"]) assert.equal(adresseApresSucces(retour(true, "Fait.", cible), "/planning-horaire"), null, cible)
    assert.equal(adresseApresSucces(retour(false, "Non."), "/planning-horaire"), null)
  })
})

describe("classeur Excel du rapport", () => {
  it("une ligne par salarié, heures en décimal, textes jamais lus comme des formules", async () => {
    const from = parseDay("2026-09-01") as Date, to = parseDay("2026-09-30") as Date
    const p = planShift({ day: "2026-09-07", start: "08:00", end: "15:30", breakMinutes: "", position: "", note: "" }, "Europe/Paris")
    assert.ok(p.ok)
    const rows = buildHoursReport({
      employees: [{ id: "e1", firstName: "=CMD()", lastName: "Martin", jobTitle: null }],
      contracts: [{ id: "c", employeeId: "e1", type: "CDI", startDate: from, endDate: null, weeklyMinutes: 2100, hourlyRateCents: 1250, monthlyBaseCents: null }],
      shifts: [{ id: "s", employeeId: "e1", startAt: p.value.startAt, endAt: p.value.endAt, breakMinutes: 0 }], timeclocks: [], from, to, timeZone: "Europe/Paris",
    })
    const buffer = await hoursReportWorkbook({ rows, mondays: rows[0].weeks.map((w) => w.monday), from, to, companyName: "Société test" })
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(buffer as unknown as ArrayBuffer)
    const ws = wb.getWorksheet("Heures")
    assert.ok(ws)
    const header = (ws.getRow(3).values as unknown[]).slice(1)
    const line = (ws.getRow(4).values as unknown[]).slice(1)
    assert.equal(ws.rowCount, 4)
    assert.equal(line[0], "Martin")
    assert.equal(line[1], "'=CMD()")
    assert.equal(line[header.indexOf("Heures / semaine")], 35)
    assert.equal(line[header.indexOf("Taux horaire (€)")], 12.5)
    assert.equal(line[header.indexOf("Heures prévues")], 7.5)
    assert.equal(line[header.indexOf("Sem. du 2026-09-07")], 7.5)
    assert.equal(safeCell("Durand"), "Durand")
    for (const v of ["=1+1", "+33", "-2", "@x"]) assert.equal(safeCell(v), `'${v}`)
  })
})
