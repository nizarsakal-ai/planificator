/**
 * Heures RH, lot 9 : contrôles de câblage (lecture des sources, aucune base). Aucune migration, gardes de la page et des
 * actions du salarié, fiche et société jamais lues d'un formulaire, courbe des effectifs réservée aux administrateurs.
 */
import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
import { describe, it } from "node:test"
import { adresseApresSucces } from "@/lib/actions/retour-action"

const read = (f: string) => readFileSync(f, "utf8")
const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n")
const body = (src: string, name: string) => { const i = src.indexOf(`export async function ${name}(`); assert.ok(i >= 0, name); const j = src.indexOf("\nexport ", i + 1); return src.slice(i, j < 0 ? undefined : j) }

describe("base de données", () => {
  it("le lot 9 n'ajoute aucune migration : celle du lot 10 suit directement celle du lot 8", () => {
    const dirs = readdirSync("prisma/migrations").filter((d) => /^\d{14}_/.test(d)).sort()
    const i = dirs.indexOf("20261214090000_hr_half_days_carry_over_shift_offers")
    assert.ok(i >= 0)
    assert.equal(dirs[i + 1], "20261215090000_hr_contract_signatures_departments")
  })
})

describe("« Mes acomptes »", () => {
  const page = code(read("src/app/(dashboard)/mes-acomptes/page.tsx"))
  const actions = code(read("src/lib/actions/hr-payroll.actions.ts"))
  const service = code(read("src/lib/payroll-prep/payroll-detail.service.ts"))
  const access = code(read("src/lib/hr-hours/access.ts"))
  it("page gardée par les deux drapeaux et la session ; aucune lecture avant la garde ; fiche jamais lue de l'adresse", () => {
    assert.match(body(access, "hrSelfPayrollPageAccess"), /if \(!isHrHoursEnabled\(\) \|\| !isHrPayrollEnabled\(\)\) notFound\(\)/)
    assert.ok(page.indexOf("await hrSelfPayrollPageAccess()") < page.indexOf("listMyAdvances("))
    assert.match(page, /listMyAdvances\(prisma, self\)/)
    assert.doesNotMatch(page, /params\.(employeeId|companyId|id)\b/)
    assert.doesNotMatch(page, /name="(employeeId|companyId|userId|status)"/)
  })
  it("actions du salarié : drapeaux, fiche de la session, aucun identifiant de salarié ni de société lu du formulaire", () => {
    for (const name of ["requestMyAdvanceAction", "cancelMyAdvanceAction"]) {
      const b = body(actions, name)
      assert.match(b, /return runSelf\(/)
      assert.doesNotMatch(b, /"employeeId"|"companyId"|"userId"|requireHrHoursAdmin/)
    }
    const runSelf = actions.slice(actions.indexOf("async function runSelf("), actions.indexOf("export async function requestMyAdvanceAction("))
    assert.match(runSelf, /if \(!isHrHoursEnabled\(\) \|\| !isHrPayrollEnabled\(\)\) return retour\(false/)
    assert.match(runSelf, /await resolveHrSelf\(\)/)
    assert.match(body(actions, "requestMyAdvanceAction"), /svc\.requestMyAdvance\(prisma, self, \{ month, amount, note \}, parisToday\(serverNow\(\)\)\)/)
  })
  it("service : verrou de la fiche avant le plafond, période du mois gardée, écritures bornées à la fiche de la session", () => {
    const request = body(service, "requestMyAdvance")
    assert.ok(request.indexOf("FOR UPDATE") < request.indexOf("salaryAdvance.count("))
    assert.ok(request.indexOf("guardMonth(") < request.indexOf("salaryAdvance.create("))
    assert.match(request, /employeeId: self\.employeeId, year: d\.year/)
    const cancel = body(service, "cancelMyAdvance")
    assert.match(cancel, /a\.employeeId !== self\.employeeId/)
    assert.match(cancel, /a\.status !== "PENDING" \|\| a\.createdById !== self\.userId/)
    assert.match(cancel, /deleteMany\(\{ where: \{ id: a\.id, companyId: self\.companyId, employeeId: self\.employeeId, status: "PENDING" \} \}\)/)
    assert.match(body(service, "listMyAdvances"), /where: \{ companyId: self\.companyId, employeeId: self\.employeeId \}/)
  })
  it("ni montant ni nom dans le journal et les notifications du lot", () => {
    const lot = service.slice(service.indexOf("export async function decideAdvance("), service.indexOf("export interface AdvanceRow"))
    for (const m of lot.matchAll(/(?:audit\(|message: |title: )[^\n]*/g)) assert.doesNotMatch(m[0], /amountCents|firstName|lastName|\$\{/)
  })
  it("retour après action : la page se rouvre sur elle-même, jamais comme cible", () => {
    assert.equal(adresseApresSucces({ etat: "ok", message: "Demande envoyée." } as never, "/mes-acomptes"), "/mes-acomptes?ok=Demande+envoy%C3%A9e.")
    assert.equal(adresseApresSucces({ etat: "ok", message: "x", cible: "/mes-acomptes" } as never, "/dashboard"), null)
    assert.equal(adresseApresSucces({ etat: "ok", message: "x" } as never, "/mes-acomptes/autre"), null)
  })
  it("lien proposé au salarié seulement si le lot paie est allumé", () => {
    for (const f of ["src/app/(dashboard)/mes-absences/page.tsx", "src/app/(dashboard)/planning/moi/page.tsx"]) {
      assert.match(code(read(f)), /\{isHrHoursEnabled\(\) && isHrPayrollEnabled\(\) && \(\s*<p[^>]*>\s*<a href="\/mes-acomptes"/)
    }
  })
})

describe("pré-paie", () => {
  it("le calcul lit les deux colonnes de demi-journée ; l'écran et l'export écrivent les jours à la française", () => {
    assert.match(code(read("src/lib/payroll-prep/prepay.service.ts")), /startDate: true, endDate: true, startsAfternoon: true, endsAtNoon: true/)
    assert.match(code(read("src/app/(dashboard)/pre-paie/[periodId]/page.tsx")), /daysPlain\(l\.absenceDays\[k\]\)/)
    assert.match(code(read("src/lib/payroll-prep/payroll-detail.core.ts")), /value: daysPlain\(l\.absenceDays\[k\]\)/)
  })
})

describe("courbe des effectifs", () => {
  const page = code(read("src/app/(dashboard)/employes/page.tsx"))
  it("réservée aux administrateurs, module allumé, société de la session", () => {
    assert.match(page, /isHrHoursEnabled\(\) && \["ADMIN", "SUPER_ADMIN"\]\.includes\(session\.user\.role\) && rows\.length > 0\s*\? await getHeadcountSeries\(prisma, companyId,/)
  })
  it("lecture seule, bornée à la société ; graphique doublé d'un tableau pour les lecteurs d'écran", () => {
    const service = code(read("src/lib/hr-hours/headcount.service.ts"))
    assert.match(service, /where: \{ companyId \}/)
    assert.doesNotMatch(service, /\.(create|update|delete|upsert)\w*\(/)
    const chart = code(read("src/components/hr-hours/HeadcountChart.tsx"))
    assert.doesNotMatch(chart, /"use client"/)
    assert.match(chart, /<svg[^>]*aria-hidden="true"/)
    assert.match(chart, /<table className="sr-only">/)
  })
})
