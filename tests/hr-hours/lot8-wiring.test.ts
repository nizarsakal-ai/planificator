/**
 * Heures RH, lot 8 : contrôles de câblage (lecture des sources, aucune base). Migration en ajout seul et son script Neon,
 * gardes des pages et des actions, société et salarié jamais lus d'un formulaire, journal en lecture seule.
 */
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync, readdirSync } from "node:fs"
import { describe, it } from "node:test"

const MIGRATION = "20261214090000_hr_half_days_carry_over_shift_offers"
const read = (f: string) => readFileSync(f, "utf8")
const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n")
const body = (src: string, name: string) => { const i = src.indexOf(`export async function ${name}(`); assert.ok(i >= 0, name); const j = src.indexOf("\nexport ", i + 1); return src.slice(i, j < 0 ? undefined : j) }

describe("migration", () => {
  const sql = read(`prisma/migrations/${MIGRATION}/migration.sql`)
  const statements = sql.split("\n").filter((l) => !l.startsWith("--")).join("\n")
  it("dernière migration ; ajout seul : trois colonnes, un type, une table, aucune donnée lue ni réécrite", () => {
    const dirs = readdirSync("prisma/migrations").filter((d) => /^\d{14}_/.test(d)).sort()
    assert.equal(dirs.at(-1), MIGRATION)
    assert.doesNotMatch(statements.replace(/ON DELETE RESTRICT ON UPDATE CASCADE/g, ""), /\b(DROP|DELETE|UPDATE|INSERT|TRUNCATE|RENAME|ALTER COLUMN|SET NOT NULL)\b/)
    assert.equal((statements.match(/ADD COLUMN/g) ?? []).length, 3)
    assert.match(statements, /ALTER TABLE "absences" ADD COLUMN "startsAfternoon" BOOLEAN NOT NULL DEFAULT false;/)
    assert.match(statements, /ALTER TABLE "absences" ADD COLUMN "endsAtNoon" BOOLEAN NOT NULL DEFAULT false;/)
    assert.match(statements, /ALTER TABLE "leave_policies" ADD COLUMN "carryOverCapX100" INTEGER;/)
    assert.equal((statements.match(/CREATE TABLE/g) ?? []).length, 1)
    assert.equal((statements.match(/CREATE TYPE/g) ?? []).length, 1)
    assert.doesNotMatch(statements, /ON DELETE CASCADE/)
  })
  it("script Neon : même corps, checksum du fichier, refus hors neondb, au rejeu et sans la migration précédente", () => {
    const runbook = read(`docs/runbooks/neon-${MIGRATION}.sql`)
    assert.ok(runbook.includes(sql.trimEnd()))
    assert.ok(runbook.includes(`'${createHash("sha256").update(sql).digest("hex")}'`))
    assert.match(runbook, /^BEGIN;/m)
    assert.match(runbook, /COMMIT;\s*$/)
    assert.match(runbook, /current_database\(\) <> 'neondb'/)
    assert.match(runbook, new RegExp(`Migration ${MIGRATION} déjà appliquée`))
    assert.match(runbook, /Migration préalable 20261213090000_hr_messaging_device_badges absente/)
  })
  it("schéma Prisma : mêmes colonnes et même table", () => {
    const schema = read("prisma/schema.prisma")
    assert.match(schema, /startsAfternoon\s+Boolean\s+@default\(false\)/)
    assert.match(schema, /endsAtNoon\s+Boolean\s+@default\(false\)/)
    assert.match(schema, /carryOverCapX100\s+Int\?/)
    assert.match(schema, /model ShiftOffer \{[^}]+@@map\("shift_offers"\)/)
  })
})

describe("proposition de remplacement", () => {
  const actions = code(read("src/lib/actions/hr-comfort.actions.ts"))
  const service = code(read("src/lib/hr-hours/comfort.service.ts"))
  it("le responsable propose et retire (garde des heures RH) ; le salarié répond pour lui-même, sans identifiant de fiche dans le formulaire", () => {
    assert.match(body(actions, "proposeShiftAction"), /return run\(async \(ctx\) =>[\s\S]+svc\.proposeShift\(prisma, ctx, reqId\(form, "shiftId"\), reqId\(form, "employeeId"\), serverNow\(\)\)/)
    assert.match(body(actions, "cancelShiftOfferAction"), /return run\(async \(ctx\) =>[\s\S]+svc\.cancelShiftOffer\(prisma, ctx, reqId\(form, "offerId"\)\)/)
    const respond = body(actions, "respondShiftOfferAction")
    assert.match(respond, /return runSelf\(async \(self\) =>[\s\S]+svc\.respondToShiftOffer\(prisma, self, reqId\(form, "offerId"\), accept, serverNow\(\)\)/)
    assert.doesNotMatch(respond, /"employeeId"|"companyId"/)
  })
  it("service : la proposition est cherchée par société ET par salarié de la session ; relue sous verrou ; mêmes contrôles que « Confier »", () => {
    const respond = body(service, "respondToShiftOffer")
    assert.match(respond, /const mine = \{ id: offerId, companyId: self\.companyId, employeeId: self\.employeeId, status: "PENDING" as const \}/)
    assert.ok(respond.indexOf("lockEmployee") < respond.indexOf("tx.shiftOffer.count({ where: mine })"))
    assert.ok(respond.indexOf("assertCanTakeOver") < respond.indexOf("tx.workShift.updateMany"))
    for (const name of ["proposeShift", "reassignShift"]) assert.match(body(service, name), /assertCanTakeOver\(tx, ctx\.companyId, shift, target\.id, timeZone\)/, name)
    for (const name of ["proposeShift", "cancelShiftOffer", "respondToShiftOffer"]) assert.match(body(service, name), /await audit\(tx, (ctx|self), "(CREATED|UPDATED)", "ShiftOffer"/, name)
    assert.doesNotMatch(service, /type: "(?!ASSIGNMENT_CREATED|DEADLINE)[A-Z_]+" as const, title: accept/)
  })
  it("écrans : boutons Proposer et Confier côté responsable ; Accepter et Refuser dans « Mon planning », seulement si les lots sont allumés", () => {
    const page = code(read("src/app/(dashboard)/planning-horaire/remplacements/page.tsx"))
    assert.match(page, /const ctx = await hrComfortPageAccess\(\)\n\s+if \(!ctx\) return <AdminOnlyNotice \/>/)
    for (const action of ["proposeShiftAction", "cancelShiftOfferAction", "reassignShiftAction"]) assert.match(page, new RegExp(`<FormulaireRetour action=\\{${action}\\}>`), action)
    const mine = code(read("src/app/(dashboard)/planning/moi/page.tsx"))
    assert.match(mine, /isHrHoursEnabled\(\) && isHrComfortEnabled\(\) && employee\.active \? await listMyShiftOffers\(prisma, session\.user\.companyId!, employee\.id, new Date\(\)\) : \[\]/)
    assert.match(mine, /<FormulaireRetour action=\{respondShiftOfferAction\}>\s+<input type="hidden" name="offerId" value=\{o\.id\} \/><input type="hidden" name="answer" value="accept" \/>/)
    assert.doesNotMatch(mine, /name="employeeId"/)
  })
})

describe("demi-journées et report", () => {
  it("les demi-journées ne sont enregistrées que si le lot des congés est allumé ; les cases ne s'affichent qu'à cette condition", () => {
    const actions = code(read("src/lib/actions/absence.actions.ts"))
    assert.match(actions, /const halfDays = \(input: CreateAbsenceInput\) => \(isHrLeaveEnabled\(\) \? halfDaysOf\(input\) : \{\}\)/)
    assert.equal((actions.match(/\.\.\.halfDays\(parsed\.data\),/g) ?? []).length, 2)
    assert.match(code(read("src/app/(dashboard)/absences/page.tsx")), /halfDays=\{isHrLeaveEnabled\(\)\}/)
    assert.match(code(read("src/app/(dashboard)/mes-absences/page.tsx")), /halfDays=\{leaveOn\}/)
    for (const f of ["AbsenceForm", "DemanderAbsenceDialog"]) assert.match(code(read(`src/components/absences/${f}.tsx`)), /\{halfDays && \(/, f)
  })
  it("une demi-journée ne bloque ni un créneau ni un remplacement ; le solde lit les deux colonnes", () => {
    const hours = code(read("src/lib/hr-hours/hr-hours.service.ts")), comfort = code(read("src/lib/hr-hours/comfort.service.ts"))
    assert.equal((hours.match(/NOT: \[\{ startDate: s\.day, startsAfternoon: true \}, \{ endDate: s\.day, endsAtNoon: true \}\]/g) ?? []).length, 2)
    assert.match(comfort, /NOT: \[\{ startDate: day, startsAfternoon: true \}, \{ endDate: day, endsAtNoon: true \}\]/)
    assert.match(comfort, /absent: absences\.some\(\(a\) => a\.employeeId === e\.id && coversWholeDay\(a, day\)\)/)
    assert.match(code(read("src/lib/hr-hours/leave.service.ts")), /status: true, startsAfternoon: true, endsAtNoon: true \}/)
  })
  it("règle : le plafond de report passe par le formulaire, l'action et le service", () => {
    assert.match(code(read("src/app/(dashboard)/planning-horaire/conges/regles/page.tsx")), /name="carryOverCap"/)
    assert.match(code(read("src/lib/actions/hr-leave.actions.ts")), /carryOverCap = champ\(form, "carryOverCap", 8\)[\s\S]+svc\.savePolicy\(prisma, ctx, \{[^}]*carryOverCap,/)
    assert.match(code(read("src/app/(dashboard)/planning-horaire/conges/page.tsx")), /fmtDays\(b\.carryOverX100\)/)
  })
})

describe("journal d'activité", () => {
  it("page réservée aux responsables, garde avant toute lecture ; lecture seule, bornée par la société de session", () => {
    const page = code(read("src/app/(dashboard)/planning-horaire/journal/page.tsx"))
    const guard = page.indexOf("const ctx = await hrHoursPageAccess()")
    assert.ok(guard > 0)
    assert.match(page, /const ctx = await hrHoursPageAccess\(\)\n\s+if \(!ctx\) return <AdminOnlyNotice \/>\n/)
    for (const call of ["await searchParams", "listHrJournal("]) assert.ok(page.indexOf(call, page.indexOf("export default")) > guard, call)
    assert.match(page, /listHrJournal\(prisma, ctx\.companyId, filter\)/)
    assert.doesNotMatch(page, /"use client"|FormulaireRetour|searchParams\.companyId|method="post"/)
    const service = code(read("src/lib/hr-hours/journal.service.ts"))
    assert.match(service, /const where = \{ companyId, entityType: \{ in: \[\.\.\.journalTypes\(filter\)\] \}/)
    assert.doesNotMatch(service, /\.(create|update|delete|upsert|createMany|updateMany|deleteMany)\(|oldValue|newValue|\$executeRaw|\$queryRaw/)
    assert.match(code(read("src/components/hr-hours/HrHoursTabs.tsx")), /\{ key: "journal", label: "Journal", href: "\/planning-horaire\/journal" \}/)
  })
})
