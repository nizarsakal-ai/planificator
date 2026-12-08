/**
 * Heures RH, lot 3 : contrôles statiques (migration additive, drapeaux, gardes, page publique de la tablette, secrets jamais
 * affichés). Données synthétiques uniquement, aucune base.
 */
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync, readdirSync } from "node:fs"
import { describe, it } from "node:test"
import { authorizedCallback } from "@/auth.config"
import { adresseApresSucces, retour } from "@/lib/actions/retour-action"
import { isHrAttendanceEnabled } from "@/lib/hr-hours/hr-attendance-feature-flag"
import { KIOSK_COOKIE } from "@/lib/hr-hours/kiosk-cookie"

const MIGRATION_DIR = "20261210090000_hr_attendance_punches_kiosks"
const sql = readFileSync(`prisma/migrations/${MIGRATION_DIR}/migration.sql`, "utf8")
const read = (f: string) => readFileSync(f, "utf8")
const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n")
const NEW_TABLES = ["kiosk_devices", "timeclock_events", "employee_kiosk_pins", "attendance_days"]
const PAGES = "src/app/(dashboard)/planning-horaire"

describe("migration du pointage étendu", () => {
  const body = sql.split("\n").filter((l) => !l.startsWith("--")).join("\n")
  it("dernière migration ; additive : trois énumérations et quatre tables neuves, aucune donnée lue ni écrite", () => {
    const dirs = readdirSync("prisma/migrations").filter((d) => /^\d{14}_/.test(d)).sort()
    assert.ok(dirs.includes(MIGRATION_DIR))
    assert.doesNotMatch(body, /\bDROP\b|\bTRUNCATE\b|\bINSERT\b|\bRENAME\b|ALTER TYPE/i)
    assert.doesNotMatch(body.replace(/ON (?:DELETE|UPDATE) (?:RESTRICT|CASCADE)/g, ""), /\bUPDATE\b|\bDELETE\b/i)
    assert.deepEqual([...body.matchAll(/CREATE TYPE "(\w+)"/g)].map((m) => m[1]), ["PunchDirection", "PunchSource", "AttendanceStatus"])
    assert.deepEqual([...body.matchAll(/CREATE TABLE "([a-z_]+)"/g)].map((m) => m[1]), NEW_TABLES)
    for (const m of body.matchAll(/(?:ALTER TABLE|CREATE TABLE|ON) "([a-z_]+)"/g)) assert.ok(NEW_TABLES.includes(m[1]), m[1])
    assert.doesNotMatch(body, /"timeclocks"/, "la table du pointage existant n'est pas touchée")
  })
  it("clés sans cascade ; un salarié et sa société toujours cohérents ; bornes en base", () => {
    for (const t of ["timeclock_events", "employee_kiosk_pins", "attendance_days"]) assert.match(sql, new RegExp(`"${t}_employeeId_companyId_fkey"\\s+FOREIGN KEY \\("employeeId", "companyId"\\) REFERENCES "employees"\\("id", "companyId"\\)\\s+ON DELETE RESTRICT`), t)
    assert.match(sql, /"kiosk_devices_companyId_fkey"\s+FOREIGN KEY \("companyId"\) REFERENCES "companies"\("id"\)\s+ON DELETE RESTRICT/)
    assert.match(sql, /"timeclock_events_kioskId_fkey"\s+FOREIGN KEY \("kioskId"\) REFERENCES "kiosk_devices"\("id"\)\s+ON DELETE RESTRICT/)
    assert.doesNotMatch(sql, /ON DELETE CASCADE/)
    assert.match(sql, /CREATE UNIQUE INDEX "kiosk_devices_keyHash_key"/)
    assert.match(sql, /CREATE UNIQUE INDEX "attendance_days_employeeId_day_key" ON "attendance_days"\("employeeId", "day"\)/)
    for (const c of ["kiosk_devices_name_bound", "kiosk_devices_key_shape", "timeclock_events_position_bound", "timeclock_events_kiosk_source", "timeclock_events_manual_traced", "timeclock_events_void_traced", "employee_kiosk_pins_attempts_bound", "attendance_days_minutes_bound", "attendance_days_note_bound"]) assert.ok(sql.includes(c), c)
  })
  it("schéma Prisma : mêmes tables, aucune cascade, ni jeton ni code en clair", () => {
    const schema = read("prisma/schema.prisma")
    for (const t of NEW_TABLES) assert.ok(schema.includes(`@@map("${t}")`), t)
    const lot = schema.split("// Heures RH, lot 3 (08/12/2026)")[1]
    assert.doesNotMatch(lot, /onDelete: Cascade/)
    const fields = lot.replace(/\/\/.*$/gm, "")
    assert.match(fields, /keyHash\s+String\s+@unique/)
    assert.match(fields, /pinHash\s+String/)
    assert.doesNotMatch(fields, /^\s*(?:token|key|pin|code)\s+String/m)
  })
  it("script Neon : même corps que la migration, empreinte exacte, gardes de base, de rejeu et d'ordre", () => {
    const runbook = read(`docs/runbooks/neon-${MIGRATION_DIR}.sql`)
    assert.ok(runbook.includes(sql.trimEnd()))
    assert.ok(runbook.includes(`'${createHash("sha256").update(readFileSync(`prisma/migrations/${MIGRATION_DIR}/migration.sql`)).digest("hex")}'`))
    assert.match(runbook, /current_database\(\) <> 'neondb'/)
    assert.match(runbook, /Migration 20261210090000_hr_attendance_punches_kiosks déjà appliquée/)
    assert.match(runbook, /Migration préalable 20261209090000_hr_leave_policies_adjustments absente/)
    assert.equal([...runbook.matchAll(/^BEGIN;$/gm)].length, 1)
    assert.equal([...runbook.matchAll(/^COMMIT;$/gm)].length, 1)
  })
})

describe("drapeaux et gardes", () => {
  it("le lot 3 exige son drapeau et celui du module ; éteint par défaut", () => {
    assert.equal(isHrAttendanceEnabled({}), false)
    assert.equal(isHrAttendanceEnabled({ HR_ATTENDANCE_ENABLED: "true" }), false)
    assert.equal(isHrAttendanceEnabled({ HR_HOURS_ENABLED: "true" }), false)
    assert.equal(isHrAttendanceEnabled({ HR_HOURS_ENABLED: "true", HR_ATTENDANCE_ENABLED: "1" }), false)
    assert.equal(isHrAttendanceEnabled({ HR_HOURS_ENABLED: "true", HR_LEAVE_ENABLED: "true" }), false)
    assert.equal(isHrAttendanceEnabled({ HR_HOURS_ENABLED: "true", HR_ATTENDANCE_ENABLED: "true" }), true)
  })
  it("pages du responsable : garde du lot avant toute lecture ; société jamais lue de l'adresse", () => {
    for (const f of [`${PAGES}/presences/page.tsx`, `${PAGES}/presences/[jour]/page.tsx`, `${PAGES}/tablettes/page.tsx`]) {
      const src = code(read(f))
      // Lot 7 : les présences acceptent aussi un chef d'équipe (son équipe seulement) ; les tablettes restent aux administrateurs.
      const guard = src.indexOf(f.includes("/presences/") ? "await hrAttendanceScopePageAccess()" : "await hrAttendancePageAccess()")
      assert.ok(guard > 0, f)
      for (const call of ["await searchParams", "await params", "prisma"]) { const at = src.indexOf(call, src.indexOf("export default")); if (at >= 0) assert.ok(at > guard, `${f} : ${call}`) }
      assert.doesNotMatch(src, /params\.companyId|searchParams\.companyId|"use client"/, f)
    }
    const access = code(read("src/lib/hr-hours/access.ts"))
    assert.match(access, /export async function hrAttendancePageAccess\(\)[^}]+if \(!isHrAttendanceEnabled\(\)\) notFound\(\)\s+return hrHoursPageAccess\(\)/)
  })
  it("actions du responsable : drapeau du lot puis administrateur de la session ; aucune société lue du formulaire", () => {
    const src = code(read("src/lib/actions/hr-attendance.actions.ts"))
    assert.match(src, /^"use server"/)
    // Lot 7 : la garde est choisie par action ; par défaut l'administrateur de la session, sauf les cinq actions de présence.
    assert.match(src, /if \(!isHrAttendanceEnabled\(\)\) throw new HrHoursAccessError\("MODULE_DISABLED"\)\s+result = await fn\(await guarded\(guard\)\)/)
    assert.match(src, /async function run\(fn: \(ctx: svc\.AttendanceCtx\) => Promise<Outcome>, guard: Guard = "ADMIN"\)/)
    assert.match(src, /if \(guard === "ADMIN"\) \{ const c: HrHoursContext = await requireHrHoursAdmin\(\)/)
    assert.doesNotMatch(src, /form\.get\("companyId"\)|champ\(form, "companyId"/)
    const admin = ["registerKioskAction", "revokeKioskAction", "setKioskPinAction", "clearKioskPinAction", "addManualPunchAction", "voidPunchAction", "validateAttendanceAction", "validateAllAttendanceAction", "unvalidateAttendanceAction"]
    for (const name of admin) assert.match(src, new RegExp(`export async function ${name}\\(a: RetourAction \\| FormData, b\\?: FormData\\) \\{\\s+const form = formulaireDe\\(a, b\\)\\s+return ${admin.indexOf(name) < 4 ? "run" : "runAttendance"}\\(`), name)
    assert.deepEqual([...src.matchAll(/export async function (\w+)/g)].map((m) => m[1]), [...admin, "punchFromPhoneAction", "kioskPunchAction"])
  })
  it("badgeage : drapeau d'abord ; téléphone = fiche de la session ; tablette = jeton du cookie, aucune session ; sens jamais reçu de l'appelant", () => {
    const src = code(read("src/lib/actions/hr-attendance.actions.ts"))
    const phone = src.slice(src.indexOf("export async function punchFromPhoneAction"), src.indexOf("export async function kioskPunchAction"))
    const kiosk = src.slice(src.indexOf("export async function kioskPunchAction"))
    for (const part of [phone, kiosk]) assert.ok(part.indexOf("if (!isHrAttendanceEnabled()) return") < part.indexOf("prisma"), "drapeau avant toute lecture")
    assert.match(phone, /where: \{ userId: session\.user\.id, companyId: session\.user\.companyId, active: true \}/)
    assert.doesNotMatch(phone, /employeeId: unknown|direction: unknown/)
    assert.doesNotMatch(kiosk, /auth\(\)|session/)
    assert.match(kiosk, /svc\.kioskFromToken\(prisma, \(await cookies\(\)\)\.get\(KIOSK_COOKIE\)\?\.value, now\)/)
    assert.doesNotMatch(kiosk, /direction: unknown|companyId: unknown/)
    const service = code(read("src/lib/hr-hours/attendance.service.ts"))
    assert.match(service, /const direction = nextDirection\(last, now\)/)
  })
  it("service : lectures bornées par la société ; un badgeage ne se supprime jamais ; écritures sous verrou par salarié", () => {
    const src = code(read("src/lib/hr-hours/attendance.service.ts"))
    for (const m of src.matchAll(/\.(?:findMany|findFirst|count)\(\{\s*where: \{([^}]*)/g)) assert.match(m[1], /companyId/, m[0])
    assert.doesNotMatch(src, /timeclockEvent\.(?:delete|deleteMany|upsert)/)
    assert.equal([...src.matchAll(/timeclockEvent\.updateMany/g)].length, 1, "seule l'annulation motivée modifie un badgeage")
    assert.doesNotMatch(src, /timeclockEvent\.update\(/)
    assert.ok([...src.matchAll(/await lockEmployee\(tx, /g)].length >= 5)
  })
  it("onglets « Présences » et « Tablettes » affichés seulement si le lot est allumé", () => {
    const tabs = code(read("src/components/hr-hours/HrHoursTabs.tsx"))
    assert.match(tabs, /ATTENDANCE_TABS: readonly string\[\] = \["presences", "tablettes"\]/)
    assert.match(tabs, /!ATTENDANCE_TABS\.includes\(t\.key\) \|\| isHrAttendanceEnabled\(\)/)
  })
  it("page « Pointage » du salarié : nouvel écran seulement si le lot est allumé, sinon l'écran d'origine", () => {
    const src = code(read("src/app/(dashboard)/pointage/page.tsx"))
    assert.match(src, /isHrAttendanceEnabled\(\)/)
    assert.match(src, /PunchWidget/)
    assert.match(src, /PointageWidget/)
  })
})

describe("page publique de la tablette", () => {
  const req = (pathname: string) => ({ nextUrl: new URL(`http://localhost${pathname}`) })
  const user = (role: string) => ({ user: { id: "u1", role, companyId: "c1", email: "u@example.com", name: "U" } })
  it("« /tablette » exactement : ouverte sans session comme avec ; rien d'autre n'est ouvert par cette règle", () => {
    assert.equal(authorizedCallback({ auth: null, request: req("/tablette") } as never), true)
    assert.equal(authorizedCallback({ auth: user("EMPLOYEE"), request: req("/tablette") } as never), true)
    for (const p of ["/tablette/x", "/tablettes", "/planning-horaire/tablettes", "/planning-horaire/presences", "/pointage"]) assert.notEqual(authorizedCallback({ auth: null, request: req(p) } as never), true, p)
  })
  it("404 si le lot est éteint ; jamais indexée ; rien sans tablette reconnue ; jeton lu du cookie seulement", () => {
    const src = code(read("src/app/tablette/page.tsx"))
    assert.ok(src.indexOf("if (!isHrAttendanceEnabled()) notFound()") > 0)
    assert.ok(src.indexOf("if (!isHrAttendanceEnabled()) notFound()") < src.indexOf("kioskFromToken("))
    assert.ok(src.indexOf("kioskFromToken(") < src.indexOf("kioskRoster("))
    assert.match(src, /robots: \{ index: false, follow: false \}/)
    assert.match(src, /force-dynamic/)
    assert.doesNotMatch(src, /searchParams|auth\(\)/)
  })
  it("le jeton ne sort que dans un cookie httpOnly strict ; ni jeton ni code ne sont affichés ni journalisés", () => {
    const actions = code(read("src/lib/actions/hr-attendance.actions.ts"))
    assert.equal(KIOSK_COOKIE, "pf_kiosk")
    assert.match(actions, /\.set\(KIOSK_COOKIE, r\.value\.token, \{ httpOnly: true, secure: process\.env\.NODE_ENV === "production", sameSite: "strict", path: "\/"/)
    assert.equal([...actions.matchAll(/\.token\b/g)].length, 1)
    assert.doesNotMatch(actions, /okMessage: [^\n]*\$\{[^}]*(?:token|pin)/i)
    assert.doesNotMatch(actions, /console\.\w+\([^)]*(?:token|pin)\b/i)
    const service = code(read("src/lib/hr-hours/attendance.service.ts"))
    assert.doesNotMatch(service, /console\./)
    assert.doesNotMatch(service, /detail[^\n]*\$\{(?:token|pin)\}/)
    assert.match(service, /keyHash: hashKioskToken\(token\)/)
    assert.match(service, /bcrypt\.hash\(plan\.value, 10\)/)
    for (const f of [`${PAGES}/tablettes/page.tsx`, "src/app/tablette/page.tsx", "src/components/hr-hours/KioskPad.tsx"]) assert.doesNotMatch(code(read(f)), /keyHash|pinHash|\.token\b/, f)
    assert.match(code(read(`${PAGES}/tablettes/page.tsx`)), /name="pin"[^>]*autoComplete="off"/)
  })
  it("liste de la tablette : prénom et initiale seulement, salariés actifs ayant un code", () => {
    const service = code(read("src/lib/hr-hours/attendance.service.ts"))
    assert.match(service, /where: \{ companyId, active: true, kioskPins: \{ some: \{\} \} \}/)
    assert.match(service, /label: `\$\{e\.firstName\} \$\{e\.lastName\.slice\(0, 1\)\.toUpperCase\(\)\}\.`/)
  })
})

describe("retour des formulaires", () => {
  it("pages rouvertes après une action : tablettes, présences du jour et d'un jour donné", () => {
    const ok = retour(true, "Fait.")
    for (const p of ["/planning-horaire/tablettes", "/planning-horaire/presences", "/planning-horaire/presences/2026-12-07"]) assert.equal(adresseApresSucces(ok, p), `${p}?ok=Fait.`, p)
    for (const p of ["/planning-horaire/presences/hier", "/planning-horaire/presences/2026-12-07/x", "/planning-horaire/tablettes/1", "/tablette", "/presences"]) assert.equal(adresseApresSucces(ok, p), null, p)
  })
})
