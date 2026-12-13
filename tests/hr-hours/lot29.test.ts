/**
 * Heures RH, lot 29 — date limite de signature : saisie facultative (aujourd'hui à un an), demande « délai dépassé » le
 * lendemain du dernier jour, plus signable ni relançable, retirée d'elle-même au renvoi. Tests purs et de câblage.
 */
import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
import { describe, it } from "node:test"
import { MAX_DUE_DAYS, SIGNATURE_STATE_BADGE, SIGNATURE_STATE_LABEL, STAFF_ERRORS, dueLabel, isExpired, planDueDate, signatureState } from "@/lib/hr-hours/staff.core"

const read = (p: string) => readFileSync(p, "utf8")
const day = (s: string) => new Date(`${s}T00:00:00Z`)

describe("saisie de la date limite", () => {
  it("vide = sans limite ; aujourd'hui à un an inclus ; sinon refusée", () => {
    assert.deepEqual(planDueDate("", "2026-12-10"), { ok: true, value: null })
    assert.deepEqual(planDueDate(" 2026-12-10 ", "2026-12-10"), { ok: true, value: "2026-12-10" })
    assert.deepEqual(planDueDate("2027-12-10", "2026-12-10"), { ok: true, value: "2027-12-10" })
    assert.equal(MAX_DUE_DAYS, 365)
    for (const bad of ["2026-12-09", "2027-12-11", "2026-02-30", "10/12/2026", "demain"]) assert.deepEqual(planDueDate(bad, "2026-12-10"), { ok: false, error: STAFF_ERRORS.dueDate }, bad)
  })
})

describe("délai dépassé", () => {
  it("le dernier jour est inclus ; seules les demandes en attente expirent", () => {
    const s = { status: "PENDING" as const, dueDate: day("2026-12-10") }
    assert.equal(isExpired(s, "2026-12-10"), false)
    assert.equal(isExpired(s, "2026-12-11"), true)
    assert.equal(isExpired({ status: "SIGNED", dueDate: day("2026-12-10") }, "2026-12-20"), false)
    assert.equal(isExpired({ status: "PENDING", dueDate: null }, "2030-01-01"), false)
  })
  it("état « Délai dépassé » seulement avec le jour de la société", () => {
    const s = { status: "PENDING" as const, terms: "t", kind: "CONTRACT", dueDate: day("2026-12-10") }
    assert.equal(signatureState(s, "t"), "PENDING")
    assert.equal(signatureState(s, "t", "2026-12-11"), "EXPIRED")
    assert.equal(SIGNATURE_STATE_LABEL.EXPIRED, "Délai dépassé")
    assert.ok(SIGNATURE_STATE_BADGE.EXPIRED)
    assert.equal(dueLabel(day("2026-12-31")), "à signer au plus tard le 31 décembre 2026")
  })
})

describe("câblage", () => {
  const svc = read("src/lib/hr-hours/staff.service.ts")
  it("service : date contrôlée avec le jour de la société ; demande expirée retirée au renvoi ; signature et relance refusées après le délai", () => {
    assert.match(svc, /const todayKey = await todayOf\(tx, ctx\.companyId, now\)\s*\n\s*const due = planDueDate\(input\.dueDate \?\? "", todayKey\)/)
    assert.match(svc, /for \(const old of stale\.filter\(\(x\) => isExpired\(x, todayKey\)\)\)/)
    assert.match(svc, /"Demande au délai dépassé retirée avant un nouvel envoi\."/)
    assert.match(svc, /if \(isExpired\(s, await todayOf\(tx, self\.companyId, now\)\)\) fail\(STAFF_ERRORS\.expired\)/)
    assert.match(svc, /if \(isExpired\(sig, await todayOf\(tx, ctx\.companyId, now\)\)\) fail\(STAFF_ERRORS\.expiredReminder\)/)
    // Le refus reste possible après le délai.
    const decline = svc.slice(svc.indexOf("export async function declineMine"), svc.indexOf("export async function getMyContractView"))
    assert.doesNotMatch(decline, /isExpired/)
  })
  it("action : date bornée sans troncature, heure du serveur", () => {
    const a = read("src/lib/actions/hr-staff.actions.ts")
    assert.match(a, /dueDate = champ\(form, "dueDate", 10\)/)
    assert.match(a, /if \(dueDate === null\) return \{ ok: false, error: STAFF_ERRORS\.dueDate \}/)
    assert.match(a, /\{ kind, title, body, dueDate \}, serverNow\(\)\)/)
  })
  it("formulaires : champ facultatif borné ; pages : état et date affichés, signature masquée après le délai", () => {
    for (const f of ["src/components/hr-hours/SignatureSendForm.tsx", "src/components/hr-hours/AttestationRequestForm.tsx", "src/components/hr-hours/EmployeeContractCard.tsx"]) {
      assert.match(read(f), /<Input name="dueDate" type="date" min=\{today\} max=\{maxDue\} \/>/, f)
    }
    const mine = read("src/app/(dashboard)/mon-contrat/page.tsx")
    assert.match(mine, /const expired = isExpired\(s, formatDay\(today\)\)/)
    assert.match(mine, /\{expired \? \(/)
    assert.match(read("src/app/(dashboard)/planning-horaire/signatures/page.tsx"), /const canRemind = r\.status === "PENDING" && !expired/)
    assert.match(read("src/app/(dashboard)/planning-horaire/contrats/page.tsx"), /signatureState\(last, contractTerms\(c\), todayKey\)/)
    assert.match(read("src/components/hr-hours/EmployeeContractCard.tsx"), /signatureState\(r, terms, today\)/)
  })
  it("migration : une colonne facultative, rien d'autre", () => {
    const dirs = readdirSync("prisma/migrations").filter((d) => /^\d{14}_/.test(d)).sort()
    const own = "20261228090000_hr_signature_due_date"
    assert.ok(dirs.includes(own), "migration du lot 29 présente")
    const sql = read(`prisma/migrations/${own}/migration.sql`).split("\n").filter((l) => !l.trim().startsWith("--") && l.trim()).join("\n")
    assert.equal(sql, `ALTER TABLE "employee_contract_signatures" ADD COLUMN "dueDate" DATE;`)
    assert.match(read("prisma/schema.prisma"), /  dueDate       DateTime\?               @db\.Date/)
  })
})
