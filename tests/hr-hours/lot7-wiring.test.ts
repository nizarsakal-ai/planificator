/**
 * Heures RH, lot 7 (finitions) : contrôles statiques. Aucune migration, gardes des actions, périmètre du chef d'équipe,
 * adresses de retour, drapeaux des cartes ajoutées. Données synthétiques uniquement, aucune base.
 */
import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
import { describe, it } from "node:test"
import { adresseApresSucces, retour } from "@/lib/actions/retour-action"
import { teamScopeOf } from "@/lib/hr-hours/attendance.core"

const read = (f: string) => readFileSync(f, "utf8")
const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n")
const body = (src: string, name: string) => { const i = src.indexOf(`export async function ${name}(`); assert.ok(i >= 0, name); const j = src.indexOf("\nexport ", i + 1); return src.slice(i, j < 0 ? undefined : j) }

describe("aucune migration", () => {
  it("le lot 7 n'ajoute aucune migration (celle du lot 6 est suivie de celle du lot 8) ; le message de publication réutilise un type existant", () => {
    const dirs = readdirSync("prisma/migrations").filter((d) => /^\d{14}_/.test(d)).sort()
    assert.deepEqual(dirs.slice(dirs.indexOf("20261213090000_hr_messaging_device_badges"), dirs.indexOf("20261213090000_hr_messaging_device_badges") + 2), ["20261213090000_hr_messaging_device_badges", "20261214090000_hr_half_days_carry_over_shift_offers"])
    const svc = code(read("src/lib/hr-hours/hr-hours.service.ts"))
    assert.match(svc, /type: "ASSIGNMENT_CREATED" as const, title, message: message\(p\.id\), link: "\/planning\/moi"/)
    assert.match(read("prisma/schema.prisma"), /enum NotificationType \{[^}]*ASSIGNMENT_CREATED/)
  })
})

describe("périmètre d'un chef d'équipe", () => {
  it("membres de ses équipes, sans doublon, lui-même exclu, ordre stable", () => {
    assert.deepEqual(teamScopeOf("lead", [{ members: [{ employeeId: "b" }, { employeeId: "lead" }] }, { members: [{ employeeId: "a" }, { employeeId: "b" }] }]), ["a", "b"])
    assert.deepEqual(teamScopeOf("lead", [{ members: [{ employeeId: "lead" }] }]), [])
    assert.deepEqual(teamScopeOf("lead", []), [])
  })
  it("garde : drapeaux avant la session ; administrateur = toute la société ; chef d'équipe = équipes actives, membres actuels, même société ; les autres rôles refusés", () => {
    const src = code(read("src/lib/hr-hours/access.ts"))
    const fn = body(src, "resolveHrAttendanceScope")
    assert.ok(fn.indexOf("isHrHoursEnabled() || !isHrAttendanceEnabled()") < fn.indexOf("await auth()"))
    assert.match(fn, /if \(admin\.ok\) return \{ ok: true, scope: \{ [^}]*team: null \} \}/)
    assert.match(fn, /session\?\.user\?\.role !== "TEAM_LEADER"\) return admin/)
    assert.match(fn, /where: \{ userId, companyId, active: true \}/)
    assert.match(fn, /ledTeams: \{ where: \{ active: true, companyId \}, select: \{ members: \{ where: \{ leftAt: null, employee: \{ companyId \} \}/)
    assert.match(fn, /if \(!leader \|\| leader\.ledTeams\.length === 0\) return \{ ok: false, reason: "FORBIDDEN" \}/)
    assert.doesNotMatch(fn, /formData|searchParams|cookies\(/)
  })
  it("actions : seules les cinq actions de présence acceptent un chef d'équipe ; tablettes et codes restent aux administrateurs", () => {
    const src = code(read("src/lib/actions/hr-attendance.actions.ts"))
    for (const a of ["addManualPunchAction", "voidPunchAction", "validateAttendanceAction", "validateAllAttendanceAction", "unvalidateAttendanceAction"]) assert.match(body(src, a), /return runAttendance\(/, a)
    for (const a of ["registerKioskAction", "revokeKioskAction", "setKioskPinAction", "clearKioskPinAction"]) { assert.match(body(src, a), /return run\(/, a); assert.doesNotMatch(body(src, a), /runAttendance/, a) }
    assert.match(src, /return \{ companyId: s\.companyId, userId: s\.userId, scope: s\.team \}/)
    assert.match(src, /if \(!isHrAttendanceEnabled\(\)\) throw new HrHoursAccessError\("MODULE_DISABLED"\)\n\s*result = await fn\(await guarded\(guard\)\)/)
  })
  it("service : chaque écriture de présence contrôle le périmètre ; pages et vue passent par lui", () => {
    const svc = code(read("src/lib/hr-hours/attendance.service.ts"))
    for (const f of ["addManualPunch", "validateAttendance", "validateAllReady"]) assert.match(body(svc, f), /outOfScope\(ctx, /, f)
    for (const f of ["voidPunch", "unvalidateAttendance"]) assert.match(svc.slice(svc.indexOf(`export function ${f}(`), svc.indexOf("\nexport ", svc.indexOf(`export function ${f}(`) + 1)), /outOfScope\(ctx, /, f)
    for (const p of ["src/app/(dashboard)/planning-horaire/presences/page.tsx", "src/app/(dashboard)/planning-horaire/presences/[jour]/page.tsx"]) {
      const page = code(read(p))
      assert.match(page, /const ctx = await hrAttendanceScopePageAccess\(\)\n\s*if \(!ctx\) return <AdminOnlyNotice \/>/)
    }
    const view = code(read("src/components/hr-hours/AttendanceDayView.tsx"))
    assert.match(view, /getAttendanceView\(prisma, ctx\.companyId, day, serverNow\(\), ctx\.team\)/)
    assert.match(view, /\{teamOnly\n?\s*\? <PageBanner[^\n]*\n\s*: <><PageBanner[^\n]*<HrHoursTabs active="presences" \/><\/>\}/)
    for (const p of ["tablettes", "contrats", "rapport", "acomptes", "echeances", "remplacements"]) assert.doesNotMatch(read(`src/app/(dashboard)/planning-horaire/${p}/page.tsx`), /hrAttendanceScopePageAccess/, p)
  })
})

describe("créneaux, copie de semaine et contrat", () => {
  const actions = code(read("src/lib/actions/hr-hours.actions.ts"))
  it("actions sous la garde administrateur ; aucune société ni adresse de retour lue du formulaire", () => {
    for (const a of ["updateShiftAction", "copyWeekAction", "updateContractAction"]) {
      const fn = body(actions, a)
      assert.match(fn, /return (?:avecService\(await )?run\(async \(ctx\) =>/, a)
      assert.doesNotMatch(fn, /companyId|returnTo|"cible"/, a)
    }
    assert.match(body(actions, "updateShiftAction"), /cible: `\/planning-horaire\/semaine\/\$\{r\.value\.monday\}`/)
    assert.match(body(actions, "copyWeekAction"), /cible: `\/planning-horaire\/semaine\/\$\{r\.value\.monday\}`/)
  })
  it("service : modification et copie bornées par la société, sous verrou du salarié, journalisées", () => {
    const svc = code(read("src/lib/hr-hours/hr-hours.service.ts"))
    const up = body(svc, "updateShift"), copy = body(svc, "copyWeek"), contract = body(svc, "updateContract")
    assert.match(up, /findFirst\(\{ where: \{ id: shiftId, companyId: ctx\.companyId \}/)
    assert.ok(up.indexOf("lockEmployee(tx, shift.employeeId)") < up.indexOf("tx.workShift.updateMany"))
    assert.match(up, /NOT: \{ id: shift\.id \}/)
    assert.match(up, /HR_HOURS_ERRORS\.dayValidated/)
    assert.match(copy, /where: \{ companyId: ctx\.companyId, startAt: \{ gte: src\.from, lt: src\.to \}, \.\.\.inDepartment\(ctx\.companyId, opts\.departmentId\) \}/)
    assert.ok(copy.indexOf("await lockEmployee(tx, id)") < copy.indexOf("tx.workShift.createMany"))
    assert.doesNotMatch(copy, /data\.push\(\{[^}]*(?:status|toReplace)/)   // statut par défaut du schéma : brouillon
    assert.match(read("prisma/schema.prisma"), /model WorkShift \{[^}]*status\s+WorkShiftStatus\s+@default\(DRAFT\)/)
    assert.match(contract, /findFirst\(\{ where: \{ id: contractId, companyId: ctx\.companyId \}/)
    for (const f of [up, copy, contract]) assert.match(f, /await audit\(tx, ctx, /)
  })
  it("fiche de l'employé : carte Contrat pour les administrateurs, sous le drapeau ; la fiche est rouverte après l'action, jamais comme cible libre", () => {
    const page = code(read("src/app/(dashboard)/employes/[id]/page.tsx"))
    assert.match(page, /\{isAdmin && isHrHoursEnabled\(\) && \(\n\s*<EmployeeContractCard companyId=\{employee\.companyId\} employeeId=\{employee\.id\}/)
    const card = code(read("src/components/hr-hours/EmployeeContractCard.tsx"))
    assert.match(card, /findMany\(\{ where: \{ companyId, employeeId \}/)
    assert.equal(adresseApresSucces(retour(true, "Contrat modifié."), "/employes/emp_1"), "/employes/emp_1?ok=Contrat+modifi%C3%A9.")
    assert.equal(adresseApresSucces(retour(true, "x", "/employes/emp_1"), "/planning-horaire"), null)
    assert.equal(adresseApresSucces(retour(true, "x"), "/employes"), null)
    assert.equal(adresseApresSucces(retour(true, "x"), "/employes/emp_1/extra"), null)
    assert.equal(adresseApresSucces(retour(false, "x"), "/employes/emp_1"), null)
  })
})

describe("tableau de bord", () => {
  it("compteurs lus sous les drapeaux ; chef d'équipe limité à son équipe ; lecture seule", () => {
    const page = code(read("src/app/(dashboard)/dashboard/page.tsx"))
    assert.match(page, /const hrTodo = isHrHoursEnabled\(\) \? await getHrTodo\(prisma, companyId, now, \{ attendance: isHrAttendanceEnabled\(\), comfort: isHrComfortEnabled\(\) \}\) : null/)
    assert.match(page, /isHrHoursEnabled\(\) && isHrAttendanceEnabled\(\)\n\s*\? await getHrTodo\(prisma, companyId, new Date\(\), \{ attendance: true, comfort: false \}, teamScopeOf\(employee\.id, employee\.ledTeams\)\)/)
    const svc = code(read("src/lib/hr-hours/hr-todo.service.ts"))
    assert.doesNotMatch(svc, /\.(create|update|delete|upsert)\w*\(/)
    assert.match(svc, /if \(flags\.comfort && !scope\)/)
    for (const m of svc.matchAll(/db\.\w+\.(?:findMany|count)\(\{ where: \{ (\w+)/g)) assert.equal(m[1], "companyId")
  })
})
