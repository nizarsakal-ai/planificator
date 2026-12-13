/**
 * Heures RH, lot 12 : contrôles de câblage (lecture des sources, aucune base). Aucune migration ; jours fériés montrés
 * au planning, au rapport et au classeur ; filtre par service borné à la société ; contrat de l'import créé dans la
 * transaction de la ligne, journal sans nom.
 */
import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
import { describe, it } from "node:test"

const read = (f: string) => readFileSync(f, "utf8")
const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n")
const body = (src: string, name: string) => { const i = src.indexOf(`export async function ${name}(`); assert.ok(i >= 0, name); const j = src.indexOf("\nexport ", i + 1); return src.slice(i, j < 0 ? undefined : j) }

describe("base de données", () => {
  it("ce lot n'ajoute aucune migration : celle du lot 11 reste la dernière", () => {
    const dirs = readdirSync("prisma/migrations").filter((d) => /^\d{14}_/.test(d)).sort()
    assert.deepEqual(readdirSync("prisma/migrations").filter((d) => d > "20261216090000_z" && d < "20261217090000"), [], "aucune migration entre celle du lot 11 et celle du lot 15")
  })
})

describe("jours fériés", () => {
  it("rapport : le calendrier légal est fourni par le service ; colonne à l'écran, au total et au classeur", () => {
    const svc = code(read("src/lib/hr-hours/hr-hours.service.ts"))
    assert.match(body(svc, "getHoursReport"), /isHoliday: \(day\) => \{ const d = parseDay\(day\); return d !== null && isRetainedHoliday\(d, rules\) \}/) // lot 24 : jours retenus par la convention
    const view = read("src/components/hr-hours/HoursReportView.tsx")
    assert.match(view, /<abbr title="Heures prévues un jour férié" className="no-underline">Férié<\/abbr>/)
    assert.match(view, /fmtMinutes\(r\.holidayMinutes\)/)
    assert.match(view, /fmtMinutes\(total\(\(r\) => r\.holidayMinutes\)\)/)
    assert.match(view, /colSpan=\{[78]\} className="border-l px-3 py-1 text-center">Total prévu/)
    assert.match(view, /déjà comptées dans le total/)
    const xlsx = read("src/lib/hr-hours/hours-report-xlsx.ts")
    assert.match(xlsx, /"Heures de nuit", ("Heures du dimanche", )?"Heures un jour férié", ("Heures du 1er mai \(payé double\)", )?"Jours prévus"/)
    assert.match(xlsx, /hours\(r\.nightMinutes\), (hours\(r\.sundayMinutes\), )?hours\(r\.holidayMinutes\), (hours\(r\.mayDayMinutes\), )?r\.plannedDays/)
  })
  it("planning : le jour férié est nommé dans l'en-tête de sa colonne", () => {
    const view = read("src/components/hr-hours/WeekPlanningView.tsx")
    assert.match(view, /const holiday = publicHolidayName\(d\)/)
    assert.match(view, /Férié · \{holiday\}/)
  })
  it("le cœur du rapport ne dépend pas du module des congés (pas de dépendance circulaire)", () => {
    assert.doesNotMatch(read("src/lib/hr-hours/hr-hours.core.ts"), /from "@\/lib\/hr-hours\/leave\.core"/)
  })
})

describe("planning : filtre par service", () => {
  const view = code(read("src/components/hr-hours/WeekPlanningView.tsx"))
  it("le service choisi est cherché parmi ceux de la société ; salariés et créneaux filtrés ensemble", () => {
    assert.match(view, /prisma\.hrDepartment\.findMany\(\{ where: \{ companyId: ctx\.companyId \}/)
    assert.match(view, /const department = departments\.find\(\(d\) => d\.id === params\.service\) \?\? null/)
    assert.match(view, /getWeekView\(prisma, ctx\.companyId, monday, \{ departmentId: department\?\.id \}\)/)
    const fn = body(code(read("src/lib/hr-hours/hr-hours.service.ts")), "getWeekView")
    assert.match(fn, /db\.employee\.findMany\(\{ where: \{ companyId, active: true, \.\.\.\(opts\.departmentId \? \{ departmentLink: \{ departmentId: opts\.departmentId, companyId \} \} : \{\}\) \}/)
    assert.match(fn, /db\.workShift\.findMany\(\{ where: \{ companyId, startAt: \{ gte: from, lt: to \}, \.\.\.\(opts\.departmentId \? \{ employee: \{ departmentLink: \{ departmentId: opts\.departmentId, companyId \} \} \} : \{\}\) \}/)
  })
  it("le filtre suit la navigation entre les semaines ; il est dit sur quoi portent publier et copier", () => {
    assert.equal([...view.matchAll(/\$\{query\}/g)].length, 3, "semaine précédente, cette semaine, semaine suivante")
    assert.match(view, /<form method="get" action=\{`\/planning-horaire\/semaine\/\$\{mondayKey\}`\}/)
    assert.match(view, /publier ou copier la semaine ne porte alors que sur eux/, "lot 13 : limités au service affiché")
    assert.match(view, /\{departments\.length > 0 && \(/, "aucune liste tant qu'aucun service n'existe")
  })
  it("les pages passent les paramètres de l'adresse à la vue, après la garde d'accès", () => {
    for (const f of ["src/app/(dashboard)/planning-horaire/page.tsx", "src/app/(dashboard)/planning-horaire/semaine/[lundi]/page.tsx"]) {
      const page = code(read(f))
      assert.match(page, /hrHoursPageAccess\(\)[\s\S]+params=\{await searchParams\}/, f)
    }
  })
})

describe("import : contrat de la ligne", () => {
  const fn = body(code(read("src/lib/hr-hours/comfort.service.ts")), "importEmployees")
  it("créé dans la transaction de la ligne, recontrôlé, sans chevauchement, borné par la société", () => {
    const tx = fn.indexOf("await db.$transaction(async (tx) => {"), create = fn.indexOf("tx.employeeContract.create("), end = fn.indexOf('out.push({ line: row.line, email: row.email, status: "CREATED"')
    assert.ok(tx > 0 && create > tx && end > create)
    assert.match(fn, /if \(row\.contractType\) \{\s+const plan = planContract\(\{ type: row\.contractType, startDate: row\.hiredAt, endDate: row\.contractEnd, weeklyHours: row\.weeklyHours, hourlyRate: row\.hourlyRate, monthlyBase: "" \}\)\s+if \(!plan\.ok\) throw new Error/)
    assert.match(fn, /tx\.employeeContract\.findMany\(\{ where: \{ companyId: ctx\.companyId, employeeId: profile\.id \}/)
    assert.match(fn, /if \(existing\.some\(\(c\) => contractsOverlap\(c, plan\.value\)\)\) throw new Error/)
    assert.match(fn, /data: \{ \.\.\.plan\.value, companyId: ctx\.companyId, employeeId: profile\.id, createdById: ctx\.userId \}/)
    assert.match(fn, /await audit\(tx, ctx, "CREATED", "EmployeeContract", contract\.id, "Contrat créé par import Excel"\)/, "libellé fixe : ni nom ni salaire")
  })
  it("la confirmation renvoie les colonnes du contrat et le serveur recontrôle tout", () => {
    const form = read("src/components/hr-hours/EmployeeImportForm.tsx")
    assert.match(form, /hiredAt, contractType, weeklyHours, contractEnd, hourlyRate(, team, teamLead)? \}\) => \(\{ line, firstName, lastName, email, jobTitle, phone, hiredAt, contractType, weeklyHours, contractEnd, hourlyRate(, team, teamLead)? \}\)/)
    assert.match(form, /<th scope="col" className=\{TH\}>Contrat<\/th>/)
    const actions = code(read("src/lib/actions/hr-import.actions.ts"))
    assert.match(actions, /const KEYS = IMPORT_COLUMNS\.map\(\(c\) => c\.key\)/)
    assert.match(body(actions, "confirmEmployeeImportAction"), /validateImportRows\(HEADER, lines, \(i\) => numbers\[i\]\)/)
  })
  it("modèle et page d'aide à jour", () => {
    assert.match(read("src/lib/hr-hours/employee-import-xlsx.ts"), /"15\/01\/2026", "CDI", "35", "", "12,50"[\],]/)
    assert.match(read("src/app/(dashboard)/planning-horaire/import/page.tsx"), /le contrat est créé avec la fiche et commence à la date d&apos;embauche/)
  })
})
