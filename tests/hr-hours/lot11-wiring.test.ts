/**
 * Heures RH, lot 11 : contrôles de câblage (lecture des sources, aucune base). Migration additive, échéance reliée à une
 * pièce du même salarié seulement, courrier éteint par défaut et jamais bloquant, filtre par service borné à la société.
 */
import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
import { describe, it } from "node:test"
import { PAYROLL_ELEMENTS } from "@/lib/payroll-prep/payroll-detail.core"

const read = (f: string) => readFileSync(f, "utf8")
const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n")
const body = (src: string, name: string) => { const i = src.indexOf(`export async function ${name}(`); assert.ok(i >= 0, name); const j = src.indexOf("\nexport ", i + 1); return src.slice(i, j < 0 ? undefined : j) }
const MIGRATION = "20261216090000_hr_deadline_documents_complementary_hours"
const PAGES = "src/app/(dashboard)/planning-horaire"

describe("base de données", () => {
  const sql = read(`prisma/migrations/${MIGRATION}/migration.sql`)
  const statements = sql.split("\n").filter((l) => !l.startsWith("--")).join("\n")
  it("la migration du lot 11 est suivie de celle du lot 15 ; elle ne touche que deux tables et ne supprime aucune donnée", () => {
    const dirs = readdirSync("prisma/migrations").filter((d) => /^\d{14}_/.test(d)).sort()
    assert.ok(dirs.includes(MIGRATION) && dirs.indexOf("20261217090000_hr_payroll_holiday_hours") > dirs.indexOf(MIGRATION))
    assert.deepEqual([...new Set([...statements.matchAll(/ALTER TABLE "([a-z_]+)"/g)].map((m) => m[1]))].sort(), ["employee_deadlines", "payroll_export_codes"])
    assert.doesNotMatch(statements, /CREATE TABLE|DROP TABLE|DROP COLUMN|ALTER COLUMN|RENAME|TRUNCATE|\bINSERT\b|DELETE FROM|\bUPDATE "/)
    assert.deepEqual([...statements.matchAll(/DROP CONSTRAINT "([a-z_A-Z]+)"/g)].map((m) => m[1]), ["payroll_export_codes_element_known"], "seule contrainte retirée, aussitôt recréée plus large")
    assert.match(statements, /ADD COLUMN "documentId" TEXT;/, "colonne facultative : aucune ligne existante à remplir")
  })
  it("échéance → pièce : clé composée avec la société, sans cascade ; index", () => {
    assert.match(statements, /FOREIGN KEY \("documentId", "companyId"\) REFERENCES "hr_documents"\("id", "companyId"\) ON DELETE RESTRICT ON UPDATE CASCADE/)
    assert.doesNotMatch(statements, /ON DELETE (CASCADE|SET NULL)/)
    assert.match(statements, /CREATE INDEX "employee_deadlines_documentId_companyId_idx" ON "employee_deadlines"\("documentId", "companyId"\)/)
  })
  it("liste fermée des éléments d'export : celle du code, et toutes les anciennes valeurs y sont encore", () => {
    const list: string[] | undefined = /"element" IN \(([^)]+)\)/.exec(statements)?.[1].split(",").map((s) => s.trim().replace(/'/g, ""))
    assert.deepEqual(list, PAYROLL_ELEMENTS.filter((e) => e !== "HOLIDAY_HOURS" && e !== "COMPLEMENTARY_25"), "HOLIDAY_HOURS (lot 15) et COMPLEMENTARY_25 (lot 22) arrivent par leur propre migration")
    const before = /"element" IN \(([^)]+)\)/.exec(read("prisma/migrations/20261211090000_hr_payroll_advances_export/migration.sql"))?.[1].split(",").map((s) => s.trim().replace(/'/g, "")) ?? []
    assert.equal(before.length, 12)
    for (const e of before) assert.ok((list as readonly string[] | undefined)?.includes(e), e)
  })
  it("schéma Prisma : même colonne, même clé, aucune cascade", () => {
    const schema = read("prisma/schema.prisma")
    const model = schema.slice(schema.indexOf("model EmployeeDeadline {"), schema.indexOf("model EmployeeDeadlineReminder {"))
    assert.match(model, /documentId\s+String\?/)
    assert.match(model, /document\s+HrDocument\?\s+@relation\(fields: \[documentId, companyId\], references: \[id, companyId\], onDelete: Restrict, onUpdate: Cascade\)/)
    assert.doesNotMatch(model, /onDelete: (Cascade|SetNull)/)
  })
})

describe("échéance reliée à un document du coffre RH", () => {
  const svc = code(read("src/lib/hr-hours/comfort.service.ts"))
  it("la pièce doit appartenir au même salarié et à la même société, dans un état lisible", () => {
    const fn = body(svc, "linkDeadlineDocument")
    assert.match(fn, /tx\.employeeDeadline\.findFirst\(\{ where: \{ id: deadlineId, companyId: ctx\.companyId \}/)
    assert.match(fn, /tx\.hrDocument\.findFirst\(\{ where: \{ id: documentId, companyId: ctx\.companyId, employeeId: deadline\.employeeId, status: \{ in: \[\.\.\.LINKABLE_DOCUMENT_STATUSES\] \} \}/)
    assert.match(fn, /if \(!doc\) fail\(COMFORT_ERRORS\.deadlineDocument\)/)
    assert.equal([...fn.matchAll(/updateMany\(\{ where: \{ id: deadline\.id, companyId: ctx\.companyId \}/g)].length, 2, "écritures bornées par la société")
    assert.equal([...fn.matchAll(/await audit\(tx, ctx, "UPDATED", "EmployeeDeadline"/g)].length, 2)
  })
  it("le journal ne porte ni titre de pièce ni nom de salarié", () => {
    for (const m of svc.matchAll(/await audit\(tx, ctx, "[A-Z]+", "EmployeeDeadline", [\w.]+, ("[^"]*"|`[^`]*`)\)/g)) assert.doesNotMatch(m[1], /\$\{|title|label|firstName|lastName/, m[1])
  })
  it("liste : seuls le titre et la période d'une pièce sont lus, pour les salariés concernés", () => {
    const fn = body(svc, "listDeadlinesView")
    assert.match(fn, /db\.hrDocument\.findMany\(\{\s+where: \{ companyId, employeeId: \{ in: concerned \}, status: \{ in: \[\.\.\.LINKABLE_DOCUMENT_STATUSES\] \} \}/)
    assert.match(fn, /select: \{ id: true, employeeId: true, title: true, period: true \}/)
    assert.match(fn, /concerned\.length === 0 \? \[\]/, "aucune lecture du coffre sans échéance")
  })
  it("action réservée au responsable ; société jamais lue du formulaire ; page : colonne Document et choix « Aucun document »", () => {
    const actions = code(read("src/lib/actions/hr-comfort.actions.ts"))
    assert.match(body(actions, "linkDeadlineDocumentAction"), /return run\(async \(ctx\) =>[\s\S]+svc\.linkDeadlineDocument\(prisma, ctx, reqId\(form, "deadlineId"\), documentId\)/)
    assert.doesNotMatch(actions, /form\.get\("companyId"\)|champ\(form, "companyId"/)
    const page = read(`${PAGES}/echeances/page.tsx`)
    assert.match(page, /<FormulaireRetour action=\{linkDeadlineDocumentAction\}/)
    assert.match(page, /<option value="">Aucun document<\/option>/)
    assert.match(page, /colSpan=\{7\}/)
    assert.match(page, /hrComfortPageAccess\(\)/)
  })
})

describe("courrier de rappel", () => {
  it("la tâche planifiée n'envoie un courrier que si le drapeau est allumé", () => {
    const route = code(read("src/app/api/cron/hr-deadline-reminders/route.ts"))
    assert.match(route, /const mailer: ReminderMailer \| undefined = isHrDeadlineEmailEnabled\(\)\s+\? /)
    assert.match(route, /: undefined\s+return NextResponse\.json\(await runDeadlineReminders\(prisma, serverNow\(\), mailer\)/)
    assert.match(route, /assertCronBearerAuth\(req\)[\s\S]+if \(!isHrComfortEnabled\(\)\)/, "gardes d'origine conservées, dans le même ordre")
    assert.doesNotMatch(route, /^import .* from "@\/lib\/email"/m, "module d'e-mail chargé à la demande : sa clé n'est pas exigée à la construction")
    assert.match(route, /\(await import\("@\/lib\/email"\)\)\.sendDeadlineReminderEmail\(/)
  })
  it("le courrier part APRÈS l'enregistrement du rappel ; un échec est compté et n'annule rien", () => {
    const fn = body(code(read("src/lib/hr-hours/comfort.service.ts")), "runDeadlineReminders")
    const created = fn.indexOf("summary.created++"), mail = fn.indexOf("await mailer(")
    assert.ok(created > 0 && mail > created)
    assert.match(fn, /const to = chosen \?\? email\s+if \(!mailer \|\| !to \|\| \(chosen && chosenDone\)\) continue\s+chosenDone = true\s+try \{\s+await mailer\(\{ to, texts, documentTitle: d\.document\?\.title \?\? null \}\)\s+summary\.emailsSent\+\+\s+\} catch \{\s+summary\.emailsFailed\+\+\s+\}/)
    assert.match(fn, /if \(e instanceof Prisma\.PrismaClientKnownRequestError && e\.code === "P2002"\) \{ summary\.alreadySent\+\+; continue \}/, "déjà prévenu : ni notification ni courrier")
  })
  it("le service ne connaît aucun fournisseur d'e-mail ; l'envoi ne compose rien", () => {
    assert.doesNotMatch(code(read("src/lib/hr-hours/comfort.service.ts")), /resend|@\/lib\/email/i)
    assert.match(code(read("src/lib/email.ts")), /export async function sendDeadlineReminderEmail\(\{ to, subject, html \}[^)]*\) \{\s+await resend\.emails\.send\(\{ from: FROM, to, subject, html \}\)\s+\}/)
  })
  it("la page dit la vérité sur le courrier", () => {
    assert.match(read(`${PAGES}/echeances/page.tsx`), /isHrDeadlineEmailEnabled\(\) \? ", doublée d'un e-mail" : "\. Aucun e-mail n'est envoyé"/)
  })
})

describe("rapport d'heures : heures complémentaires et filtre par service", () => {
  it("écran et classeur montrent les heures complémentaires", () => {
    const view = read("src/components/hr-hours/HoursReportView.tsx")
    assert.match(view, /title="Heures complémentaires \(temps partiel\)"/)
    assert.match(view, /fmtMinutes\(r\.complementaryMinutes\)/)
    assert.match(view, /fmtMinutes\(total\(\(r\) => r\.complementaryMinutes\)\)/)
    assert.match(view, /colSpan=\{[78]\} className="border-l px-3 py-1 text-center">Total prévu/)
    const xlsx = read("src/lib/hr-hours/hours-report-xlsx.ts")
    assert.match(xlsx, /"Heures normales", "Heures complémentaires", "dont complémentaires à 25 %", capLabel, "Heures supplémentaires"/) // lot 22 ; lot 23 : plafond selon la convention
    assert.match(xlsx, /hours\(r\.normalMinutes\), hours\(r\.complementaryMinutes\), hours\(r\.complementary25Minutes\), rules\.complementaryCap === "THIRD" \? r\.complementaryOverThirdWeeks : r\.complementaryOverTenthWeeks, hours\(r\.overtimeMinutes\)/)
  })
  it("pré-paie : colonne « Compl. » et règle dite", () => {
    const page = read("src/app/(dashboard)/pre-paie/[periodId]/page.tsx")
    assert.match(page, /hoursDecimal\(l\.hours\?\.complementaryMinutes \?\? 0\)/)
    assert.match(page, /les heures entre le contrat et 35 h sont complémentaires/)
  })
  it("le service choisi est cherché parmi ceux de la société, à l'écran comme à l'export", () => {
    const view = code(read("src/components/hr-hours/HoursReportView.tsx"))
    assert.match(view, /prisma\.hrDepartment\.findMany\(\{ where: \{ companyId: ctx\.companyId \}/)
    assert.match(view, /const department = departments\.find\(\(d\) => d\.id === service\) \?\? null/)
    assert.match(view, /getHoursReport\(prisma, ctx\.companyId, from, to, \{ departmentId: department\?\.id \}\)/)
    const route = code(read(`${PAGES}/rapport/[mois]/export/route.ts`))
    assert.match(route, /prisma\.hrDepartment\.findFirst\(\{ where: \{ id: wanted, companyId \}/)
    assert.match(route, /getHoursReport\(prisma, companyId, period\.from, period\.to, \{ departmentId: department\?\.id \}\)/)
    assert.match(route, /resolveHrHoursAccess\(\)/)
    const svc = code(read("src/lib/hr-hours/hr-hours.service.ts"))
    assert.match(svc, /opts\.departmentId \? \{ departmentLink: \{ departmentId: opts\.departmentId, companyId \} \} : \{\}/)
  })
  it("le filtre suit la navigation entre les mois et l'export", () => {
    const view = read("src/components/hr-hours/HoursReportView.tsx")
    assert.equal([...view.matchAll(/\$\{query\}/g)].length, 4, "mois précédent, ce mois, mois suivant, export")
    assert.match(view, /<form method="get" action=\{`\/planning-horaire\/rapport\/\$\{month\}`\}/)
  })
})
