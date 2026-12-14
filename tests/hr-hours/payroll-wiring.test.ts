/**
 * Heures RH, lot 4 : contrôles statiques (migration additive, drapeau, gardes, export, aucun calcul de paie). Données
 * synthétiques uniquement, aucune base.
 */
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync, readdirSync } from "node:fs"
import { describe, it } from "node:test"
import { adresseApresSucces, retour } from "@/lib/actions/retour-action"
import { isHrPayrollEnabled } from "@/lib/hr-hours/hr-payroll-feature-flag"
import { PAYROLL_ELEMENTS } from "@/lib/payroll-prep/payroll-detail.core"

const MIGRATION_DIR = "20261211090000_hr_payroll_advances_export"
const sql = readFileSync(`prisma/migrations/${MIGRATION_DIR}/migration.sql`, "utf8")
const read = (f: string) => readFileSync(f, "utf8")
const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n")
const NEW_TABLES = ["salary_advances", "payroll_export_codes", "employee_payroll_numbers"]

describe("migration de la paie préparée", () => {
  const body = sql.split("\n").filter((l) => !l.startsWith("--")).join("\n")
  it("migration présente ; additive : une énumération et trois tables neuves, aucune table existante touchée", () => {
    const dirs = readdirSync("prisma/migrations").filter((d) => /^\d{14}_/.test(d)).sort()
    assert.ok(dirs.includes(MIGRATION_DIR))
    assert.doesNotMatch(body, /\bDROP\b|\bTRUNCATE\b|\bINSERT\b|\bRENAME\b|ALTER TYPE/i)
    assert.doesNotMatch(body.replace(/ON (?:DELETE|UPDATE) (?:RESTRICT|CASCADE)/g, ""), /\bUPDATE\b|\bDELETE\b/i)
    assert.deepEqual([...body.matchAll(/CREATE TYPE "(\w+)"/g)].map((m) => m[1]), ["SalaryAdvanceStatus"])
    assert.deepEqual([...body.matchAll(/CREATE TABLE "([a-z_]+)"/g)].map((m) => m[1]), NEW_TABLES)
    for (const m of body.matchAll(/(?:ALTER TABLE|CREATE TABLE|ON) "([a-z_]+)"/g)) assert.ok(NEW_TABLES.includes(m[1]), m[1])
    assert.doesNotMatch(body, /"payroll_periods"|"payroll_manual_variables"|"timeclocks"/, "la pré-paie et le pointage existants ne sont pas touchés")
  })
  it("clés sans cascade ; salarié et société toujours cohérents ; bornes et liste fermée en base", () => {
    for (const t of ["salary_advances", "employee_payroll_numbers"]) assert.match(sql, new RegExp(`"${t}_employeeId_companyId_fkey"\\s+FOREIGN KEY \\("employeeId", "companyId"\\) REFERENCES "employees"\\("id", "companyId"\\)\\s+ON DELETE RESTRICT`), t)
    assert.match(sql, /"payroll_export_codes_companyId_fkey"\s+FOREIGN KEY \("companyId"\) REFERENCES "companies"\("id"\)\s+ON DELETE RESTRICT/)
    assert.doesNotMatch(sql, /ON DELETE CASCADE/)
    assert.match(sql, /CREATE UNIQUE INDEX "payroll_export_codes_companyId_element_key" ON "payroll_export_codes"\("companyId", "element"\)/)
    assert.match(sql, /CREATE UNIQUE INDEX "employee_payroll_numbers_companyId_payrollNumber_key" ON "employee_payroll_numbers"\("companyId", "payrollNumber"\)/)
    for (const c of ["salary_advances_period_bound", "salary_advances_amount_bound", "salary_advances_note_bound", "salary_advances_decision_traced", "payroll_export_codes_element_known", "payroll_export_codes_shape", "employee_payroll_numbers_shape"]) assert.ok(sql.includes(c), c)
    const list = /"element" IN \(([^)]+)\)/.exec(sql)?.[1].split(",").map((s) => s.trim().replace(/'/g, ""))
    // Lot 11 : la liste fermée a gagné les heures complémentaires ; celle du lot 4 en reste un sous-ensemble.
    for (const e of list ?? []) assert.ok((PAYROLL_ELEMENTS as readonly string[]).includes(e), e)
    const latest = /"element" IN \(([^)]+)\)/.exec(read("prisma/migrations/20261220090000_hr_payroll_complementary_25/migration.sql"))?.[1].split(",").map((s) => s.trim().replace(/'/g, ""))
    assert.deepEqual(latest, [...PAYROLL_ELEMENTS], "même liste d'éléments en base et dans le code")
  })
  it("schéma Prisma : mêmes tables, aucune cascade", () => {
    const schema = read("prisma/schema.prisma")
    for (const t of NEW_TABLES) assert.ok(schema.includes(`@@map("${t}")`), t)
    const lot = schema.split("// Heures RH, lot 4 (08/12/2026)")[1]
    assert.doesNotMatch(lot, /onDelete: Cascade/)
    assert.match(lot, /amountCents\s+BigInt/)
  })
  it("script Neon : même corps que la migration, empreinte exacte, gardes de base, de rejeu et d'ordre", () => {
    const runbook = read(`docs/runbooks/neon-${MIGRATION_DIR}.sql`)
    assert.ok(runbook.includes(sql.trimEnd()))
    assert.ok(runbook.includes(`'${createHash("sha256").update(readFileSync(`prisma/migrations/${MIGRATION_DIR}/migration.sql`)).digest("hex")}'`))
    assert.match(runbook, /current_database\(\) <> 'neondb'/)
    assert.match(runbook, /Migration 20261211090000_hr_payroll_advances_export déjà appliquée/)
    assert.match(runbook, /Migration préalable 20261210090000_hr_attendance_punches_kiosks absente/)
    assert.equal([...runbook.matchAll(/^BEGIN;$/gm)].length, 1)
    assert.equal([...runbook.matchAll(/^COMMIT;$/gm)].length, 1)
  })
})

describe("drapeau et gardes", () => {
  it("le lot 4 exige son drapeau et celui du module ; éteint par défaut", () => {
    assert.equal(isHrPayrollEnabled({}), false)
    assert.equal(isHrPayrollEnabled({ HR_PAYROLL_ENABLED: "true" }), false)
    assert.equal(isHrPayrollEnabled({ HR_HOURS_ENABLED: "true" }), false)
    assert.equal(isHrPayrollEnabled({ HR_HOURS_ENABLED: "true", HR_PAYROLL_ENABLED: "1" }), false)
    assert.equal(isHrPayrollEnabled({ HR_HOURS_ENABLED: "true", HR_ATTENDANCE_ENABLED: "true" }), false)
    assert.equal(isHrPayrollEnabled({ HR_HOURS_ENABLED: "true", HR_PAYROLL_ENABLED: "true" }), true)
  })
  it("page des acomptes : garde du lot avant toute lecture ; société jamais lue de l'adresse", () => {
    const src = code(read("src/app/(dashboard)/planning-horaire/acomptes/page.tsx"))
    const guard = src.indexOf("await hrPayrollPageAccess()")
    assert.ok(guard > 0)
    for (const call of ["await searchParams", "prisma"]) assert.ok(src.indexOf(call, src.indexOf("export default")) > guard, call)
    assert.doesNotMatch(src, /searchParams\.companyId|"use client"/)
    assert.match(code(read("src/lib/hr-hours/access.ts")), /export async function hrPayrollPageAccess\(\)[^}]+if \(!isHrPayrollEnabled\(\)\) notFound\(\)\s+return hrHoursPageAccess\(\)/)
  })
  it("réglages de l'export : drapeau du lot (404) puis garde de la pré-paie, avant toute lecture", () => {
    const src = code(read("src/app/(dashboard)/pre-paie/reglages/page.tsx"))
    const flag = src.indexOf("if (!isHrPayrollEnabled()) notFound()"), guard = src.indexOf("const ctx = await prepayPageAccess()")
    assert.ok(flag > 0 && guard > flag)
    assert.match(src, /const ctx = await prepayPageAccess\(\)\n\s+if \(!ctx\) return <AdminOnlyNotice \/>\n/)
    for (const call of ["await searchParams", "getExportSettings("]) assert.ok(src.indexOf(call, src.indexOf("export default")) > guard, call)
  })
  it("actions : drapeau du lot, puis l'autorité voulue (heures RH pour les acomptes, pré-paie pour les réglages)", () => {
    const src = code(read("src/lib/actions/hr-payroll.actions.ts"))
    assert.match(src, /^"use server"/)
    assert.match(src, /if \(!isHrPayrollEnabled\(\)\) throw new HrHoursAccessError\("MODULE_DISABLED"\)\s+result = await fn\(authority === "heures" \? await requireHrHoursAdmin\(\) : await requirePrepayAdmin\(\)\)/)
    assert.doesNotMatch(src, /form\.get\("companyId"\)|champ\(form, "companyId"/)
    const expected = { createAdvanceAction: "heures", decideAdvanceAction: "heures", deleteAdvanceAction: "heures", saveExportCodesAction: "pre-paie", savePayrollNumbersAction: "pre-paie", saveHoursRulesAction: "pre-paie" } // lot 23 : règles de la convention
    for (const [name, authority] of Object.entries(expected)) assert.match(src, new RegExp(`export async function ${name}\\(a: RetourAction \\| FormData, b\\?: FormData\\) \\{\\s+const form = formulaireDe\\(a, b\\)\\s+return run\\("${authority}", `), name)
    // Lot 9 : deux actions du salarié pour lui-même (runSelf), sans droit d'administrateur ; rien d'autre n'est exporté.
    const self = ["requestMyAdvanceAction", "cancelMyAdvanceAction"]
    for (const name of self) assert.match(src, new RegExp(`export async function ${name}\\(a: RetourAction \\| FormData, b\\?: FormData\\) \\{\\s+const form = formulaireDe\\(a, b\\)\\s+return runSelf\\(`), name)
    assert.deepEqual([...src.matchAll(/export async function (\w+)/g)].map((m) => m[1]).sort(), [...Object.keys(expected), ...self].sort())
  })
  it("service : lectures bornées par la société ; acompte figé dès que la pré-paie du mois est clôturée", () => {
    const src = code(read("src/lib/payroll-prep/payroll-detail.service.ts"))
    for (const m of src.matchAll(/\.(?:findMany|findFirst|count|deleteMany)\(\{\s*where: \{([^}]*)/g)) assert.match(m[1], /companyId/, m[0])
    assert.equal([...src.matchAll(/await guardMonth\(tx, ctx\.companyId, /g)].length, 3, "création, décision et suppression passent par le verrou du mois")
    assert.match(src, /if \(p\.status !== "OPEN"\) fail\(PAYROLL_DETAIL_ERRORS\.closed\)/)
    assert.match(src, /FROM "payroll_periods" WHERE "companyId" = \$\{companyId\} AND "year" = \$\{year\} AND "month" = \$\{month\} FOR UPDATE/)
    assert.doesNotMatch(src, /detail: `[^`]*\$\{/, "journal sans montant ni nom")
  })
  it("pré-paie : le calcul d'origine reste intact tant que le lot est éteint", () => {
    const src = code(read("src/lib/payroll-prep/prepay.service.ts"))
    assert.match(src, /const payroll = isHrPayrollEnabled\(\)/)
    assert.match(src, /if \(!payroll\) return r\n/)
    assert.match(src, /const wideStart = payroll \? mondayOf\((?:start|parseDay\(`\$\{period\.year\}-01-01`\) as Date)\) : start/)
    assert.match(src, /if \(payroll && isHrAttendanceEnabled\(\)\)/)
    assert.match(src, /const advances = payroll \? await db\.salaryAdvance\.findMany\(\{ where: \{ companyId, year: period\.year, month: period\.month, status: \{ not: "REJECTED" \} \}/)
  })
  it("export : garde de la pré-paie d'abord ; format « paie » seulement si le lot est allumé ; format inconnu = 404", () => {
    const ex = code(read("src/app/(dashboard)/pre-paie/[periodId]/export/route.ts"))
    const guard = ex.indexOf("const access = await resolvePrepayAccess()")
    assert.ok(guard > 0 && ex.indexOf("getExportSettings(") > guard && ex.indexOf("searchParams") > guard)
    assert.match(ex, /if \(format !== null && format !== "paie"(?: && format !== "detail")?\) return none\(404\)/)
    assert.match(ex, /if \(format === "paie"\) \{\s+if \(!isHrPayrollEnabled\(\)\) return none\(404\)/)
    assert.ok(ex.indexOf("if (!v.intact)") < ex.indexOf('if (format === "paie")'), "instantané altéré : aucun export, quel que soit le format")
  })
  it("écran d'une période : détail, alerte et liens du lot seulement si le drapeau est allumé", () => {
    const src = code(read("src/app/(dashboard)/pre-paie/[periodId]/page.tsx"))
    assert.match(src, /const payroll = isHrPayrollEnabled\(\)/)
    assert.match(src, /const settings = payroll \? await getExportSettings\(prisma, ctx\.companyId\) : null/)
    assert.match(src, /\{payroll && \(\s+<Card>/)
    assert.ok(src.indexOf("getExportSettings(") > src.indexOf("if (!ctx) return <AdminOnlyNotice />"))
  })
  it("onglet « Acomptes » affiché seulement si le lot est allumé ; retour d'action sur la page des acomptes et des réglages", () => {
    const tabs = code(read("src/components/hr-hours/HrHoursTabs.tsx"))
    assert.match(tabs, /PAYROLL_TABS: readonly string\[\] = \["acomptes"\]/)
    assert.match(tabs, /!PAYROLL_TABS\.includes\(t\.key\) \|\| isHrPayrollEnabled\(\)/)
    assert.equal(adresseApresSucces(retour(true, "ok"), "/planning-horaire/acomptes"), "/planning-horaire/acomptes?ok=ok")
    assert.equal(adresseApresSucces(retour(true, "ok"), "/pre-paie/reglages"), "/pre-paie/reglages?ok=ok")
    assert.equal(adresseApresSucces(retour(true, "ok"), "/planning-horaire/acomptes/x"), null)
  })
})

describe("périmètre : préparer la paie, ne pas la calculer", () => {
  it("aucun salaire, taux ni cotisation dans le code du lot ; l'application ne verse rien", () => {
    for (const f of ["src/lib/payroll-prep/payroll-detail.core.ts", "src/lib/payroll-prep/payroll-detail.service.ts", "src/lib/actions/hr-payroll.actions.ts"]) {
      assert.doesNotMatch(code(read(f)), /cotisation|taux de|salaire brut|net à payer|grossSalary|netSalary|hourlyRate/i, f)
    }
    assert.match(read("src/app/(dashboard)/planning-horaire/acomptes/page.tsx"), /L&apos;application ne verse rien/)
    assert.match(read("src/app/(dashboard)/pre-paie/[periodId]/page.tsx"), /à faire contrôler par votre cabinet comptable/)
  })
})
