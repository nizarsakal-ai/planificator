/**
 * Heures RH, lot 2 : contrôles statiques (migration additive, drapeaux, gardes, retour des formulaires, types d'absence).
 * Données synthétiques uniquement, aucune base.
 */
import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
import { describe, it } from "node:test"
import { adresseApresSucces, retour } from "@/lib/actions/retour-action"
import { isHrLeaveEnabled } from "@/lib/hr-hours/hr-leave-feature-flag"
import { parseCreateAbsenceInput } from "@/lib/validations/absence"

const MIGRATION_DIR = "20261209090000_hr_leave_policies_adjustments"
const sql = readFileSync(`prisma/migrations/${MIGRATION_DIR}/migration.sql`, "utf8")
const read = (f: string) => readFileSync(f, "utf8")
const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n")
const NEW_TABLES = ["leave_policies", "leave_adjustments"]

describe("migration des congés", () => {
  const body = sql.split("\n").filter((l) => !l.startsWith("--")).join("\n")
  it("dernière migration ; additive : deux valeurs d'énumération, deux tables neuves, aucune donnée lue ni écrite", () => {
    const dirs = readdirSync("prisma/migrations").filter((d) => /^\d{14}_/.test(d)).sort()
    assert.equal(dirs[dirs.length - 1], MIGRATION_DIR)
    assert.doesNotMatch(body, /\bDROP\b|\bTRUNCATE\b|\bINSERT\b|\bRENAME\b/i)
    assert.doesNotMatch(body.replace(/ON (?:DELETE|UPDATE) (?:RESTRICT|CASCADE)/g, ""), /\bUPDATE\b|\bDELETE\b/i)
    assert.deepEqual([...body.matchAll(/ALTER TYPE "(\w+)" ADD VALUE IF NOT EXISTS '(\w+)'/g)].map((m) => `${m[1]}.${m[2]}`), ["AbsenceType.RTT", "AbsenceType.COMP_REST"])
    assert.equal([...body.matchAll(/ALTER TYPE/g)].length, 2)
    assert.deepEqual([...body.matchAll(/CREATE TABLE "([a-z_]+)"/g)].map((m) => m[1]), NEW_TABLES)
    for (const m of body.matchAll(/(?:ALTER TABLE|CREATE TABLE|ON) "([a-z_]+)"/g)) assert.ok(NEW_TABLES.includes(m[1]), m[1])
  })
  it("les nouvelles valeurs d'AbsenceType ne sont pas utilisées dans la migration (même transaction interdite)", () => {
    assert.doesNotMatch(body.replace(/ALTER TYPE[^;]+;/g, "").replace(/CREATE TYPE "LeaveKind"[^;]+;/, ""), /'RTT'|'COMP_REST'/)
  })
  it("clés sans cascade ; unicité d'une règle par société et par type ; bornes en base", () => {
    assert.match(sql, /"leave_adjustments_employeeId_companyId_fkey"\s+FOREIGN KEY \("employeeId", "companyId"\) REFERENCES "employees"\("id", "companyId"\)\s+ON DELETE RESTRICT/)
    assert.match(sql, /"leave_policies_companyId_fkey"\s+FOREIGN KEY \("companyId"\) REFERENCES "companies"\("id"\)\s+ON DELETE RESTRICT/)
    assert.doesNotMatch(sql, /ON DELETE CASCADE/)
    assert.match(sql, /CREATE UNIQUE INDEX "leave_policies_companyId_kind_key" ON "leave_policies"\("companyId", "kind"\)/)
    for (const c of ["leave_policies_accrual_bound", "leave_policies_allowance_bound", "leave_policies_cap_bound", "leave_policies_month_bound", "leave_adjustments_days_bound", "leave_adjustments_reason_bound"]) assert.ok(sql.includes(c), c)
  })
  it("schéma Prisma : mêmes tables, aucun solde stocké, aucune cascade de suppression", () => {
    const schema = read("prisma/schema.prisma")
    for (const t of NEW_TABLES) assert.ok(schema.includes(`@@map("${t}")`), t)
    const lot = schema.split("// Heures RH, lot 2 (08/12/2026)")[1]
    assert.doesNotMatch(lot, /onDelete: Cascade/)
    assert.doesNotMatch(lot.split("\n").slice(1).join("\n").replace(/\/\/.*$/gm, ""), /balance|solde/i, "les soldes sont calculés, jamais stockés")
    assert.match(schema, /RTT \/\/ Heures RH, lot 2/)
  })
  it("script Neon : même corps que la migration, empreinte exacte, gardes de base et d'ordre", async () => {
    const runbook = read(`docs/runbooks/neon-${MIGRATION_DIR}.sql`)
    assert.ok(runbook.includes(sql.trimEnd()))
    const { createHash } = await import("node:crypto")
    assert.ok(runbook.includes(`'${createHash("sha256").update(readFileSync(`prisma/migrations/${MIGRATION_DIR}/migration.sql`)).digest("hex")}'`))
    assert.match(runbook, /current_database\(\) <> 'neondb'/)
    assert.match(runbook, /Migration préalable 20261208090000_hr_hours_contracts_shifts absente/)
    // ALTER TYPE ... ADD VALUE ne peut pas précéder un BEGIN explicite puis être utilisé : le script ne l'utilise pas.
    assert.equal([...runbook.matchAll(/^BEGIN;$/gm)].length, 1)
    assert.equal([...runbook.matchAll(/^COMMIT;$/gm)].length, 1)
  })
})

describe("drapeaux et gardes", () => {
  it("le lot 2 exige les deux drapeaux", () => {
    assert.equal(isHrLeaveEnabled({}), false)
    assert.equal(isHrLeaveEnabled({ HR_LEAVE_ENABLED: "true" }), false)
    assert.equal(isHrLeaveEnabled({ HR_HOURS_ENABLED: "true" }), false)
    assert.equal(isHrLeaveEnabled({ HR_HOURS_ENABLED: "true", HR_LEAVE_ENABLED: "1" }), false)
    assert.equal(isHrLeaveEnabled({ HR_HOURS_ENABLED: "true", HR_LEAVE_ENABLED: "true" }), true)
  })
  it("pages : garde du lot avant toute lecture ; société jamais lue de l'adresse", () => {
    for (const f of ["src/app/(dashboard)/planning-horaire/conges/page.tsx", "src/app/(dashboard)/planning-horaire/conges/regles/page.tsx"]) {
      const src = code(read(f))
      const guard = src.indexOf("await hrLeavePageAccess()")
      assert.ok(guard > 0, f)
      for (const call of ["await searchParams", "prisma, ctx.companyId"]) assert.ok(src.indexOf(call) > guard, `${f} : ${call}`)
      assert.doesNotMatch(src, /params\.companyId|searchParams\.companyId|"use client"/, f)
    }
    const access = code(read("src/lib/hr-hours/access.ts"))
    assert.match(access, /export async function hrLeavePageAccess\(\)[^}]+if \(!isHrLeaveEnabled\(\)\) notFound\(\)\s+return hrHoursPageAccess\(\)/)
  })
  it("actions : drapeau du lot puis administrateur de la session ; aucune société lue du formulaire", () => {
    const src = code(read("src/lib/actions/hr-leave.actions.ts"))
    assert.match(src, /^"use server"/)
    assert.match(src, /if \(!isHrLeaveEnabled\(\)\) throw new HrHoursAccessError\("MODULE_DISABLED"\)\s+result = await fn\(await requireHrHoursAdmin\(\)\)/)
    assert.doesNotMatch(src, /companyId/)
    for (const name of ["saveLeavePolicyAction", "addLeaveAdjustmentAction"]) assert.match(src, new RegExp(`export async function ${name}\\(a: RetourAction \\| FormData, b\\?: FormData\\) \\{\\s+const form = formulaireDe\\(a, b\\)\\s+return run\\(`), name)
  })
  it("service : chaque requête est bornée par la société ; ajustements jamais modifiés ni supprimés", () => {
    const src = code(read("src/lib/hr-hours/leave.service.ts"))
    for (const m of src.matchAll(/\.(?:findMany|findFirst)\(\{ where: \{([^}]*)/g)) assert.match(m[1], /companyId/, m[0])
    assert.doesNotMatch(src, /leaveAdjustment\.(?:update|delete|upsert)/)
    assert.equal([...src.matchAll(/historyLog\.create/g)].length, 2)
  })
  it("onglets des congés affichés seulement si le lot est allumé", () => {
    const tabs = code(read("src/components/hr-hours/HrHoursTabs.tsx"))
    assert.match(tabs, /TABS\.filter\(\(t\) => !LEAVE_TABS\.includes\(t\.key\) \|\| isHrLeaveEnabled\(\)\)/)
  })
})

describe("retour des formulaires et types d'absence", () => {
  it("pages rouvertes après une action : soldes et règles", () => {
    const ok = retour(true, "Fait.")
    for (const p of ["/planning-horaire/conges", "/planning-horaire/conges/regles"]) assert.equal(adresseApresSucces(ok, p), `${p}?ok=Fait.`, p)
    for (const p of ["/planning-horaire/conges/x", "/planning-horaire/conges/regles/1", "/conges"]) assert.equal(adresseApresSucces(ok, p), null, p)
  })
  it("RTT et repos compensateur : acceptés par la validation, refusés par les actions tant que la règle n'est pas active", () => {
    for (const type of ["RTT", "COMP_REST"]) assert.equal(parseCreateAbsenceInput({ employeeId: "e1", type, startDate: "2026-12-08", endDate: "2026-12-08" }).success, true, type)
    assert.equal(parseCreateAbsenceInput({ employeeId: "e1", type: "RTTX", startDate: "2026-12-08", endDate: "2026-12-08" }).success, false)
    const actions = code(read("src/lib/actions/absence.actions.ts"))
    assert.equal([...actions.matchAll(/if \(await typeRefuse\(/g)].length, 2)
    const service = code(read("src/lib/hr-hours/leave.service.ts"))
    assert.match(service, /export async function openExtraAbsenceTypes[^}]+if \(!isHrLeaveEnabled\(\)\) return \[\]/)
  })
  it("formulaires : RTT et repos proposés seulement par la liste reçue de la page", () => {
    for (const f of ["src/components/absences/AbsenceForm.tsx", "src/components/absences/DemanderAbsenceDialog.tsx"]) {
      const src = code(read(f))
      assert.match(src, /extraTypes\.filter\(\(v\) => EXTRA_TYPE_LABELS\[v\]\)/, f)
      assert.doesNotMatch(src.split("const EXTRA_TYPE_LABELS")[0], /RTT|COMP_REST/, f)
    }
  })
  it("pré-paie : les deux nouveaux types sont comptés en « Autre », jamais dans une colonne inconnue", () => {
    assert.match(code(read("src/lib/payroll-prep/prepay.service.ts")), /a\.type === "RTT" \|\| a\.type === "COMP_REST" \? "OTHER" : a\.type/)
  })
})
