/**
 * Heures RH, lot 10 : contrôles de câblage (lecture des sources, aucune base). Migration additive, gardes des pages et des
 * actions, fiche et société jamais lues d'un formulaire côté salarié, ni nom ni texte de contrat dans le journal.
 */
import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
import { describe, it } from "node:test"
import { adresseApresSucces } from "@/lib/actions/retour-action"
import { ALL_JOURNAL_TYPES, entityLabel } from "@/lib/hr-hours/journal.core"

const read = (f: string) => readFileSync(f, "utf8")
const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n")
const body = (src: string, name: string) => { const i = src.indexOf(`export async function ${name}(`); assert.ok(i >= 0, name); const j = src.indexOf("\nexport ", i + 1); return src.slice(i, j < 0 ? undefined : j) }
const MIGRATION = "20261215090000_hr_contract_signatures_departments"

describe("base de données", () => {
  const sql = read(`prisma/migrations/${MIGRATION}/migration.sql`)
  const statements = sql.split("\n").filter((l) => !l.startsWith("--")).join("\n")
  it("la migration du lot 10 suit celle du lot 9 et n'ajoute que du neuf", () => {
    const dirs = readdirSync("prisma/migrations").filter((d) => /^\d{14}_/.test(d)).sort()
    assert.equal(dirs[dirs.indexOf("20261214090000_hr_half_days_carry_over_shift_offers") + 1], MIGRATION)
    assert.doesNotMatch(statements.replace(/ON DELETE RESTRICT ON UPDATE CASCADE/g, ""), /\b(DROP|DELETE|UPDATE|INSERT|TRUNCATE|RENAME|ALTER COLUMN)\b/)
    for (const m of statements.matchAll(/ALTER TABLE "([a-z_]+)"/g)) assert.ok(["employee_contract_signatures", "employee_departments"].includes(m[1]), m[1])
    assert.equal([...statements.matchAll(/CREATE TABLE "/g)].length, 3)
  })
  it("une seule demande en attente par contrat ; signature toujours complète", () => {
    assert.match(statements, /CREATE UNIQUE INDEX "employee_contract_signatures_one_pending" ON "employee_contract_signatures"\("contractId"\) WHERE "status" = 'PENDING'/)
    assert.match(statements, /\("status" = 'SIGNED'\) = \("signerUserId" IS NOT NULL AND "signerName" IS NOT NULL\)/)
    assert.match(statements, /"hr_departments_companyId_name_key" ON "hr_departments"\("companyId", "name"\)/)
    assert.match(statements, /"employee_departments_pkey" PRIMARY KEY \("employeeId"\)/)
  })
})

describe("« Mon contrat »", () => {
  const page = code(read("src/app/(dashboard)/mon-contrat/page.tsx"))
  const actions = code(read("src/lib/actions/hr-staff.actions.ts"))
  const service = code(read("src/lib/hr-hours/staff.service.ts"))
  const access = code(read("src/lib/hr-hours/access.ts"))
  it("page gardée par le drapeau et la session ; aucune lecture avant la garde ; fiche jamais lue de l'adresse", () => {
    assert.match(body(access, "hrSelfContractPageAccess"), /if \(!isHrHoursEnabled\(\)\) notFound\(\)/)
    assert.ok(page.indexOf("await hrSelfContractPageAccess()") < page.indexOf("getMyContractView("))
    assert.match(page, /getMyContractView\(prisma, self\)/)
    assert.doesNotMatch(page, /params\.(employeeId|companyId|id)\b/)
    assert.doesNotMatch(page, /name="(employeeId|companyId|userId|status|contractId)"/)
  })
  it("actions du salarié : drapeau, fiche de la session, aucun identifiant de salarié ni de société lu du formulaire", () => {
    for (const name of ["signMyContractAction", "declineMyContractAction", "requestSignatureCodeAction"]) {
      const b = body(actions, name)
      assert.match(b, /return runSelf\(/)
      assert.doesNotMatch(b, /"employeeId"|"companyId"|"userId"|requireHrHoursAdmin/)
    }
    const runSelf = actions.slice(actions.indexOf("async function runSelf("), actions.indexOf("export async function requestSignatureAction("))
    assert.match(runSelf, /if \(!isHrHoursEnabled\(\)\) return retour\(false/)
    assert.match(runSelf, /await resolveHrSelf\(\)/)
    // Signature avec code (13/12/2026) : le service décide selon CONTRACT_SIGNATURE_OTP_ENABLED (éteint = lot 10).
    assert.match(body(actions, "signMyContractAction"), /accept: form\.get\("accept"\) === "oui", code \}, serverNow\(\), contractSignatureDeps\(\)\)/)
  })
  it("actions du responsable : toutes passent par la garde administrateur", () => {
    for (const name of ["requestSignatureAction", "withdrawSignatureAction", "remindSignatureAction", "createDepartmentAction", "renameDepartmentAction", "deleteDepartmentAction", "assignDepartmentAction", "countersignContractAction", "deliverSignedContractAction"]) assert.match(body(actions, name), /return run\(async \(ctx\)/)
    assert.deepEqual([...actions.matchAll(/export async function (\w+)\(/g)].map((m) => m[1]).sort(), ["assignDepartmentAction", "countersignContractAction", "createDepartmentAction", "declineMyContractAction", "deleteDepartmentAction", "deliverSignedContractAction", "remindSignatureAction", "renameDepartmentAction", "requestSignatureAction", "requestSignatureCodeAction", "signMyContractAction", "withdrawSignatureAction"])
  })
  it("service : signature bornée à la fiche de la session, verrou, nom vérifié et contrat inchangé avant l'écriture", () => {
    const lock = service.slice(service.indexOf("async function lockMine("), service.indexOf("async function notifyRequester("))
    assert.match(lock, /"companyId" = \$\{self\.companyId\} AND "employeeId" = \$\{self\.employeeId\} FOR UPDATE/)
    const sign = body(service, "signMine")
    assert.ok(sign.indexOf("if (!input.accept)") < sign.indexOf("inTx("))
    assert.ok(sign.indexOf("lockMine(") < sign.indexOf("nameMatches(") && sign.indexOf("nameMatches(") < sign.indexOf("updateMany("))
    assert.ok(sign.indexOf("contractTerms(contract) !== s.terms") < sign.indexOf("updateMany("))
    assert.match(sign, /where: \{ id: s\.id, companyId: self\.companyId, employeeId: self\.employeeId, status: "PENDING" \}/)
    assert.match(body(service, "getMyContractView"), /where: \{ companyId: self\.companyId, employeeId: self\.employeeId \}/)
  })
  it("ni nom, ni salaire, ni texte de contrat dans le journal et les notifications du lot", () => {
    for (const m of service.matchAll(/(?:await audit\(|message: "|title: ")[^\n]*/g)) assert.doesNotMatch(m[0], /firstName|lastName|terms|body|\$\{/)
  })
  it("retour après action : les pages du lot se rouvrent sur elles-mêmes, jamais comme cible", () => {
    assert.equal(adresseApresSucces({ etat: "ok", message: "Document signé." } as never, "/mon-contrat"), "/mon-contrat?ok=Document+sign%C3%A9.")
    assert.equal(adresseApresSucces({ etat: "ok", message: "Service créé." } as never, "/planning-horaire/services"), "/planning-horaire/services?ok=Service+cr%C3%A9%C3%A9.")
    assert.equal(adresseApresSucces({ etat: "ok", message: "x", cible: "/mon-contrat" } as never, "/dashboard"), null)
    assert.equal(adresseApresSucces({ etat: "ok", message: "x" } as never, "/mon-contrat/x"), null)
  })
})

describe("écrans du responsable", () => {
  it("page Services : garde avant toute lecture ; société de la session seulement", () => {
    const page = code(read("src/app/(dashboard)/planning-horaire/services/page.tsx"))
    assert.ok(page.indexOf("await hrHoursPageAccess()") < page.indexOf("getDepartmentsView("))
    assert.match(page, /getDepartmentsView\(prisma, ctx\.companyId\)/)
    assert.doesNotMatch(page, /name="companyId"/)
  })
  it("un contrat signé ne se supprime pas : la vérification précède la suppression", () => {
    const hours = code(read("src/lib/hr-hours/hr-hours.service.ts"))
    const del = body(hours, "deleteContract")
    assert.ok(del.indexOf("releaseContractSignatures(tx, ctx.companyId, contractId)") < del.indexOf("employeeContract.deleteMany("))
  })
  it("liens « Mon contrat » sous le drapeau du module ; journal : deux types de plus, avec leur libellé", () => {
    for (const f of ["src/app/(dashboard)/mes-absences/page.tsx", "src/app/(dashboard)/planning/moi/page.tsx"]) assert.match(code(read(f)), /\{isHrHoursEnabled\(\) && \(\s*<p[^>]*>\s*<a href="\/mon-contrat"/)
    for (const t of ["EmployeeContractSignature", "HrDepartment"]) assert.ok(ALL_JOURNAL_TYPES.includes(t), t)
    assert.equal(entityLabel("EmployeeContractSignature"), "Signature (contrat, avenant ou attestation)") // libellé élargi au lot 27
    assert.equal(entityLabel("HrDepartment"), "Service")
  })
})
