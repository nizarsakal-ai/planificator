/**
 * Heures RH, lot 5 : contrôles statiques (migration additive, drapeau, gardes, autorités, tâche planifiée, périmètre).
 * Données synthétiques uniquement, aucune base.
 */
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync, readdirSync } from "node:fs"
import { describe, it } from "node:test"
import { adresseApresSucces, retour } from "@/lib/actions/retour-action"
import { isHrComfortEnabled } from "@/lib/hr-hours/hr-comfort-feature-flag"
import { DEADLINE_THRESHOLDS } from "@/lib/hr-hours/comfort.core"
import { destinationNotification } from "@/components/notifications/notification-lien"

const MIGRATION_DIR = "20261212090000_hr_comfort_availability_replacement_deadlines"
const sql = readFileSync(`prisma/migrations/${MIGRATION_DIR}/migration.sql`, "utf8")
const read = (f: string) => readFileSync(f, "utf8")
const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\{\/\*[\s\S]*?\*\/\}/g, "").split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n")
const NEW_TABLES = ["employee_availabilities", "employee_deadlines", "employee_deadline_reminders"]
const PAGES = "src/app/(dashboard)/planning-horaire"

describe("migration du confort", () => {
  const body = sql.split("\n").filter((l) => !l.startsWith("--")).join("\n")
  it("dernière migration ; additive : trois tables neuves, une colonne sur les créneaux, deux types de notification", () => {
    const dirs = readdirSync("prisma/migrations").filter((d) => /^\d{14}_/.test(d)).sort()
    assert.ok(dirs.includes(MIGRATION_DIR))
    assert.doesNotMatch(body, /\bDROP\b|\bTRUNCATE\b|\bINSERT\b|\bRENAME\b|CREATE TYPE/i)
    assert.doesNotMatch(body.replace(/ON (?:DELETE|UPDATE) (?:RESTRICT|CASCADE)/g, ""), /\bUPDATE\b|\bDELETE\b/i)
    assert.deepEqual([...body.matchAll(/ALTER TYPE "(\w+)" ADD VALUE IF NOT EXISTS '(\w+)'/g)].map((m) => `${m[1]}.${m[2]}`), ["NotificationType.EMPLOYEE_DEADLINE_EXPIRING", "NotificationType.EMPLOYEE_DEADLINE_EXPIRED"])
    assert.equal([...body.matchAll(/ALTER TYPE/g)].length, 2)
    assert.deepEqual([...body.matchAll(/CREATE TABLE "([a-z_]+)"/g)].map((m) => m[1]), NEW_TABLES)
    assert.deepEqual([...body.matchAll(/ALTER TABLE "([a-z_]+)" ADD COLUMN ([^;]+);/g)].map((m) => `${m[1]}: ${m[2]}`), ['work_shifts: "toReplace" BOOLEAN NOT NULL DEFAULT false'])
    for (const m of body.matchAll(/(?:ALTER TABLE|CREATE TABLE|ON) "([a-z_]+)"/g)) assert.ok([...NEW_TABLES, "work_shifts"].includes(m[1]), m[1])
    assert.doesNotMatch(body, /"hr_documents"|"employees" (?:ADD|ALTER)|"notifications"/, "documents RH, salariés et notifications existants non modifiés")
  })
  it("clés sans cascade ; salarié et société toujours cohérents ; bornes et liste des seuils en base", () => {
    for (const t of ["employee_availabilities", "employee_deadlines"]) assert.match(sql, new RegExp(`"${t}_employeeId_companyId_fkey"\\s+FOREIGN KEY \\("employeeId", "companyId"\\) REFERENCES "employees"\\("id", "companyId"\\)\\s+ON DELETE RESTRICT`), t)
    assert.match(sql, /"employee_deadline_reminders_deadlineId_companyId_fkey"\s+FOREIGN KEY \("deadlineId", "companyId"\) REFERENCES "employee_deadlines"\("id", "companyId"\)\s+ON DELETE RESTRICT/)
    assert.doesNotMatch(sql, /ON DELETE CASCADE/)
    assert.match(sql, /CREATE UNIQUE INDEX "employee_deadline_reminders_deadlineId_dueDate_thresholdDay_key" ON "employee_deadline_reminders"\("deadlineId", "dueDate", "thresholdDays", "recipientUserId"\)/)
    for (const c of ["employee_availabilities_weekday_bound", "employee_availabilities_range_bound", "employee_deadlines_label_bound", "employee_deadlines_note_bound", "employee_deadlines_date_bound", "employee_deadline_reminders_threshold_known"]) assert.ok(sql.includes(c), c)
    const list = /"thresholdDays" IN \(([^)]+)\)/.exec(sql)?.[1].split(",").map((s) => Number(s.trim()))
    assert.deepEqual(list, [...DEADLINE_THRESHOLDS], "mêmes seuils en base et dans le code")
  })
  it("schéma Prisma : mêmes tables, aucune cascade, colonne des créneaux fausse par défaut", () => {
    const schema = read("prisma/schema.prisma")
    for (const t of NEW_TABLES) assert.ok(schema.includes(`@@map("${t}")`), t)
    const lot = schema.split("// Heures RH, lot 5 (08/12/2026)")[1]
    assert.doesNotMatch(lot, /onDelete: Cascade/)
    assert.match(schema, /toReplace\s+Boolean\s+@default\(false\)/)
    assert.match(schema, /EMPLOYEE_DEADLINE_EXPIRING\n\s+EMPLOYEE_DEADLINE_EXPIRED\n/)
  })
  it("script Neon : même corps que la migration, empreinte exacte, gardes de base, de rejeu et d'ordre", () => {
    const runbook = read(`docs/runbooks/neon-${MIGRATION_DIR}.sql`)
    assert.ok(runbook.includes(sql.trimEnd()))
    assert.ok(runbook.includes(`'${createHash("sha256").update(readFileSync(`prisma/migrations/${MIGRATION_DIR}/migration.sql`)).digest("hex")}'`))
    assert.match(runbook, /current_database\(\) <> 'neondb'/)
    assert.match(runbook, new RegExp(`Migration ${MIGRATION_DIR} déjà appliquée`))
    assert.match(runbook, /Migration préalable 20261211090000_hr_payroll_advances_export absente/)
    assert.equal([...runbook.matchAll(/^BEGIN;$/gm)].length, 1)
    assert.equal([...runbook.matchAll(/^COMMIT;$/gm)].length, 1)
  })
})

describe("drapeau et gardes", () => {
  it("le lot 5 exige son drapeau et celui du module ; éteint par défaut", () => {
    assert.equal(isHrComfortEnabled({}), false)
    assert.equal(isHrComfortEnabled({ HR_COMFORT_ENABLED: "true" }), false)
    assert.equal(isHrComfortEnabled({ HR_HOURS_ENABLED: "true" }), false)
    assert.equal(isHrComfortEnabled({ HR_HOURS_ENABLED: "true", HR_COMFORT_ENABLED: "1" }), false)
    assert.equal(isHrComfortEnabled({ HR_HOURS_ENABLED: "true", HR_PAYROLL_ENABLED: "true" }), false)
    assert.equal(isHrComfortEnabled({ HR_HOURS_ENABLED: "true", HR_COMFORT_ENABLED: "true" }), true)
  })
  it("pages du responsable : garde du lot avant toute lecture ; société jamais lue de l'adresse", () => {
    for (const page of ["disponibilites", "remplacements", "echeances", "import"]) {
      const src = code(read(`${PAGES}/${page}/page.tsx`))
      const guard = src.indexOf("const ctx = await hrComfortPageAccess()")
      assert.ok(guard > 0, page)
      assert.match(src, /const ctx = await hrComfortPageAccess\(\)\n\s+if \(!ctx\) return <AdminOnlyNotice \/>\n/, page)
      for (const call of ["await searchParams", "prisma"]) { const at = src.indexOf(call, src.indexOf("export default")); assert.ok(at < 0 || at > guard, `${page} ${call}`) }
      assert.doesNotMatch(src, /searchParams\.companyId|"use client"/, page)
    }
    assert.match(code(read("src/lib/hr-hours/access.ts")), /export async function hrComfortPageAccess\(\)[^}]+if \(!isHrComfortEnabled\(\)\) notFound\(\)\s+return hrHoursPageAccess\(\)/)
  })
  it("espace du salarié : drapeau (404), connexion, puis SA fiche active dans la société de SA session", () => {
    const access = code(read("src/lib/hr-hours/access.ts"))
    assert.match(access, /export async function hrSelfPageAccess\(\)[^}]+if \(!isHrComfortEnabled\(\)\) notFound\(\)\s+const r = await resolveHrSelf\(\)\s+if \(r === "UNAUTHENTICATED"\) redirect\("\/login"\)/)
    assert.match(access, /prisma\.employee\.findFirst\(\{ where: \{ userId, companyId, active: true \}, select: \{ id: true \} \}\)/)
    const page = code(read("src/app/(dashboard)/mes-disponibilites/page.tsx"))
    const guard = page.indexOf("const self = await hrSelfPageAccess()")
    assert.ok(guard > 0 && page.indexOf("listMyAvailability(prisma, self.companyId, self.employeeId)") > guard)
    assert.doesNotMatch(page, /employeeId"|name="employeeId"|searchParams\)\.employee/, "aucun identifiant de salarié dans le formulaire ni l'adresse")
  })
  it("actions du responsable : drapeau du lot puis garde des heures RH ; actions du salarié : sa propre fiche seulement", () => {
    const src = code(read("src/lib/actions/hr-comfort.actions.ts"))
    assert.match(src, /^"use server"/)
    assert.match(src, /if \(!isHrComfortEnabled\(\)\) throw new HrHoursAccessError\("MODULE_DISABLED"\)\s+result = await fn\(await requireHrHoursAdmin\(\)\)/)
    assert.match(src, /if \(!isHrComfortEnabled\(\)\) return retour\(false, hrHoursAccessMessage\("MODULE_DISABLED"\)\)\s+const self = await resolveHrSelf\(\)/)
    assert.doesNotMatch(src, /form\.get\("companyId"\)|champ\(form, "companyId"/)
    const admin = ["addAvailabilityAction", "deleteAvailabilityAction", "markShiftToReplaceAction", "reassignShiftAction", "proposeShiftAction", "cancelShiftOfferAction", "createDeadlineAction", "setDeadlineDateAction", "linkDeadlineDocumentAction", "deleteDeadlineAction"]
    const self = ["addMyAvailabilityAction", "deleteMyAvailabilityAction", "respondShiftOfferAction"]
    for (const name of admin) assert.match(src, new RegExp(`export async function ${name}\\(a: RetourAction \\| FormData, b\\?: FormData\\) \\{\\s+const form = formulaireDe\\(a, b\\)\\s+return (?:avecService\\(await )?run\\(async \\(ctx\\) =>`), name)
    for (const name of self) assert.match(src, new RegExp(`export async function ${name}\\(a: RetourAction \\| FormData, b\\?: FormData\\) \\{\\s+const form = formulaireDe\\(a, b\\)\\s+return runSelf\\(async \\(self\\) =>`), name)
    assert.deepEqual([...src.matchAll(/export async function (\w+)/g)].map((m) => m[1]).sort(), [...admin, ...self].sort())
    assert.match(src, /svc\.addAvailability\(prisma, self, self\.employeeId, input\)/)
    assert.match(src, /svc\.deleteAvailability\(prisma, self, reqId\(form, "availabilityId"\), self\.employeeId\)/)
    const selfBlock = src.slice(src.indexOf("export async function addMyAvailabilityAction"), src.indexOf("export async function markShiftToReplaceAction"))
    assert.doesNotMatch(selfBlock, /"employeeId"/, "le salarié ne choisit jamais la fiche visée")
  })
  it("import : drapeau puis garde ; l'aperçu ne crée rien ; la confirmation recontrôle chaque ligne ; aucun e-mail, aucun mot de passe affiché", () => {
    const src = code(read("src/lib/actions/hr-import.actions.ts"))
    assert.match(src, /^"use server"/)
    assert.match(src, /if \(!isHrComfortEnabled\(\)\) throw new HrHoursAccessError\("MODULE_DISABLED"\)\s+return await fn\(await requireHrHoursAdmin\(\)\)/)
    assert.deepEqual([...src.matchAll(/export async function (\w+)/g)].map((m) => m[1]), ["previewEmployeeImportAction", "confirmEmployeeImportAction"])
    const preview = src.slice(src.indexOf("export async function previewEmployeeImportAction"), src.indexOf("export async function confirmEmployeeImportAction"))
    assert.doesNotMatch(preview, /importEmployees|\.create\(|attachEmployee/)
    assert.match(preview, /if \(file\.size > MAX_IMPORT_BYTES\)/)
    const confirm = src.slice(src.indexOf("export async function confirmEmployeeImportAction"))
    assert.ok(confirm.indexOf("validateImportRows(HEADER, lines") > 0 && confirm.indexOf("validateImportRows(HEADER, lines") < confirm.indexOf("importEmployees("))
    assert.doesNotMatch(src, /sendWelcomeEmail|sendMail|resend|nodemailer/i)
    assert.doesNotMatch(read("src/components/hr-hours/EmployeeImportForm.tsx"), /password|mot de passe/i)
    assert.match(read("src/lib/hr-hours/comfort.service.ts"), /password: deps\.randomPassword\(\)/)
    const modele = code(read(`${PAGES}/import/modele/route.ts`))
    assert.ok(modele.indexOf("if (!isHrComfortEnabled()) return none(404)") < modele.indexOf("await resolveHrHoursAccess()"))
  })
  it("service : lectures et écritures bornées par la société ; journal sans nom ni donnée personnelle", () => {
    const src = code(read("src/lib/hr-hours/comfort.service.ts"))
    for (const m of src.matchAll(/\.(?:findMany|findFirst|count|deleteMany|updateMany)\(\{\s*where: \{([^}]*)/g)) {
      if (/dueDate: \{ lte: horizon/.test(m[1])) continue // tâche planifiée : liste des sociétés concernées, puis tout est borné société par société
      assert.match(m[1], /companyId/, m[0])
    }
    assert.doesNotMatch(src, /audit\(tx, ctx, "[A-Z]+", "\w+", [\w.]+, `/, "journal : libellés fixes seulement")
    assert.match(src, /if \(!shift\.toReplace\) fail\(COMFORT_ERRORS\.notToReplace\)/)
    assert.match(src, /for \(const id of \[before\.employeeId, target\.id\]\.sort\(\)\) await lockEmployee\(tx, id\)/, "verrous pris dans un ordre stable")
    assert.match(src, /if \(e instanceof Prisma\.PrismaClientKnownRequestError && e\.code === "P2002"\) \{ summary\.alreadySent\+\+; continue \}/)
  })
  it("tâche planifiée : secret d'abord, drapeau ensuite (404), planifiée chaque jour ; notification interne seulement", () => {
    const route = code(read("src/app/api/cron/hr-deadline-reminders/route.ts"))
    const auth = route.indexOf("assertCronBearerAuth(req)"), flag = route.indexOf("if (!isHrComfortEnabled())"), run = route.indexOf("runDeadlineReminders(")
    assert.ok(auth > 0 && flag > auth && run > flag)
    const crons = JSON.parse(read("vercel.json")).crons as { path: string; schedule: string }[]
    assert.deepEqual(crons.filter((c) => c.path === "/api/cron/hr-deadline-reminders"), [{ path: "/api/cron/hr-deadline-reminders", schedule: "20 6 * * *" }])
    assert.doesNotMatch(code(read("src/lib/hr-hours/comfort.service.ts")), /sendMail|sendWelcomeEmail|fetch\(/)
    for (const type of ["EMPLOYEE_DEADLINE_EXPIRING", "EMPLOYEE_DEADLINE_EXPIRED"]) assert.equal(destinationNotification({ type }), "/planning-horaire/echeances")
  })
  it("planning : bouton « À remplacer » et repère seulement si le lot est allumé ; lot 1 inchangé sinon", () => {
    const src = code(read("src/components/hr-hours/WeekPlanningView.tsx"))
    assert.match(src, /const comfort = isHrComfortEnabled\(\)/)
    assert.match(src, /\{comfort && \(\s+<FormulaireRetour action=\{markShiftToReplaceAction\}>/)
    assert.match(src, /const toReplaceCount = comfort \? /)
    for (const page of ["src/app/(dashboard)/planning/moi/page.tsx", "src/app/(dashboard)/mes-absences/page.tsx"]) assert.match(code(read(page)), /\{isHrComfortEnabled\(\) && \(\s+<p[^>]*>\s+<a href="\/mes-disponibilites"/, page)
  })
  it("onglets du lot affichés seulement si le drapeau est allumé ; retour d'action sur les pages du lot, jamais ailleurs", () => {
    const tabs = code(read("src/components/hr-hours/HrHoursTabs.tsx"))
    assert.match(tabs, /COMFORT_TABS: readonly string\[\] = \["disponibilites", "remplacements", "echeances", "import"\]/)
    assert.match(tabs, /!COMFORT_TABS\.includes\(t\.key\) \|\| isHrComfortEnabled\(\)/)
    for (const page of ["/planning-horaire/disponibilites", "/planning-horaire/remplacements", "/planning-horaire/echeances", "/mes-disponibilites"]) assert.equal(adresseApresSucces(retour(true, "ok"), page), `${page}?ok=ok`)
    for (const page of ["/planning-horaire/import", "/planning-horaire/echeances/x", "/mes-disponibilites/x", "/mes-disponibilitesx"]) assert.equal(adresseApresSucces(retour(true, "ok"), page), null, page)
    assert.equal(adresseApresSucces(retour(true, "ok", "/mes-disponibilites"), "/x"), null, "jamais une cible")
  })
})

describe("périmètre", () => {
  it("échéances : le coffre des documents RH n'est jamais modifié, ni aucun fichier lu (lot 11 : titre et période seulement)", () => {
    for (const f of ["src/lib/hr-hours/comfort.service.ts", "src/lib/hr-hours/comfort.core.ts", "src/lib/actions/hr-comfort.actions.ts", `${PAGES}/echeances/page.tsx`]) {
      assert.doesNotMatch(code(read(f)), /hr-documents|driveFileId|sha256|rootId/i, f)
      assert.doesNotMatch(code(read(f)), /hrDocument\.(create|createMany|update|updateMany|upsert|delete|deleteMany)\(/, f)
    }
    assert.match(read(`${PAGES}/echeances/page.tsx`), /Aucun e-mail n'est envoyé/)
  })
  it("la suggestion aide, elle ne décide pas ; la disponibilité n'empêche jamais de poser un créneau", () => {
    assert.match(read(`${PAGES}/disponibilites/page.tsx`), /elles n&apos;empêchent jamais de poser un créneau/)
    assert.doesNotMatch(code(read("src/lib/hr-hours/hr-hours.service.ts")), /employeeAvailability/, "la création d'un créneau ne lit pas les disponibilités")
  })
  it("fichier Excel : première feuille seulement, bornée ; cellules réduites à leur texte", () => {
    const src = code(read("src/lib/hr-hours/employee-import-xlsx.ts"))
    assert.match(src, /const ws = wb\.worksheets\[0\]/)
    assert.match(src, /Math\.min\(ws\.rowCount, MAX_IMPORT_ROWS \* 3 \+ 1\)/)
    assert.doesNotMatch(src, /eval|Function\(|formula/)
  })
})
