/**
 * Heures RH, lot 13 : filtre de service gardé à la réouverture du planning (aucune adresse ouverte), publier et copier
 * limités au service affiché, PDF du document signé réservé au responsable et au signataire. Sans base.
 */
import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
import { describe, it } from "node:test"
import { adresseApresSucces, avecService, retour } from "@/lib/actions/retour-action"

const read = (f: string) => readFileSync(f, "utf8")
const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n")
const body = (src: string, name: string) => { const i = src.indexOf(`export async function ${name}(`); assert.ok(i >= 0, name); const j = src.indexOf("\nexport ", i + 1); return src.slice(i, j < 0 ? undefined : j) }
const form = (service?: string) => { const f = new FormData(); if (service !== undefined) f.set("service", service); return f }

describe("adresse rouverte après une action du planning", () => {
  it("le service suit la page courante et la semaine cible ; le message reste encodé", () => {
    const r = avecService(retour(true, "Créneau supprimé."), form("dep_A-1"))
    assert.equal(adresseApresSucces(r, "/planning-horaire/semaine/2026-12-21"), "/planning-horaire/semaine/2026-12-21?service=dep_A-1&ok=Cr%C3%A9neau+supprim%C3%A9.")
    assert.equal(adresseApresSucces(r, "/planning-horaire"), "/planning-horaire?service=dep_A-1&ok=Cr%C3%A9neau+supprim%C3%A9.")
    const cible = avecService(retour(true, "ok", "/planning-horaire/semaine/2027-01-04"), form("depA"))
    assert.equal(adresseApresSucces(cible, "/planning-horaire"), "/planning-horaire/semaine/2027-01-04?service=depA&ok=ok")
  })
  it("sans service, ou hors du planning : adresse inchangée", () => {
    assert.equal(adresseApresSucces(avecService(retour(true, "ok"), form()), "/planning-horaire"), "/planning-horaire?ok=ok")
    assert.equal(adresseApresSucces(avecService(retour(true, "ok"), form("depA")), "/planning-horaire/contrats"), "/planning-horaire/contrats?ok=ok")
    assert.equal(adresseApresSucces(avecService(retour(true, "ok"), form("depA")), "/employes/abc"), "/employes/abc?ok=ok")
  })
  it("valeur mal formée : jamais reprise dans l'adresse ; une erreur n'ouvre rien", () => {
    for (const bad of ["", "a b", "x&ok=1", "../etc", "https://ailleurs.test", "é", "a".repeat(65)]) {
      assert.equal(avecService(retour(true, "ok"), form(bad)).service, undefined, bad)
    }
    assert.equal(adresseApresSucces({ ...retour(true, "ok"), service: "x&y=1" }, "/planning-horaire"), "/planning-horaire?ok=ok")
    assert.equal(adresseApresSucces(avecService(retour(false, "non"), form("depA")), "/planning-horaire"), null)
  })
})

describe("câblage : planning par service", () => {
  const view = code(read("src/components/hr-hours/WeekPlanningView.tsx"))
  it("chaque formulaire du planning renvoie le service affiché", () => {
    assert.equal([...view.matchAll(/\{department && <input type="hidden" name="service" value=\{department\.id\} \/>\}/g)].length, 6)
    assert.equal([...view.matchAll(/<FormulaireRetour action=/g)].length, 6, "un formulaire ajouté doit aussi porter le service")
  })
  it("les actions notent le service ; publier et copier le passent au service métier", () => {
    const actions = code(read("src/lib/actions/hr-hours.actions.ts"))
    for (const name of ["createShiftAction", "updateShiftAction", "copyWeekAction", "deleteShiftAction", "publishWeekAction"]) {
      assert.match(body(actions, name), /return avecService\(await run\(async \(ctx\) => \{[\s\S]+\}\), form\)\n\}/, name)
    }
    assert.match(body(code(read("src/lib/actions/hr-comfort.actions.ts")), "markShiftToReplaceAction"), /return avecService\(await run\(/)
    assert.match(body(actions, "publishWeekAction"), /svc\.publishWeek\(prisma, ctx, champ\(form, "monday", 10\) \?\? "", \{ departmentId: reqId\(form, "service"\) \|\| null \}\)/)
    assert.match(body(actions, "copyWeekAction"), /\{ departmentId: reqId\(form, "service"\) \|\| null \}\)/)
  })
  it("service métier : le service est toujours borné par la société ; boutons nommés", () => {
    const svc = code(read("src/lib/hr-hours/hr-hours.service.ts"))
    assert.match(svc, /const inDepartment = \(companyId: string, departmentId\?: string \| null\) => departmentId \? \{ employee: \{ departmentLink: \{ departmentId, companyId \} \} \} : \{\}/)
    assert.match(body(svc, "publishWeek"), /const where = \{ companyId: ctx\.companyId, status: "DRAFT" as const, startAt: \{ gte: from, lt: to \}, \.\.\.inDepartment\(ctx\.companyId, opts\.departmentId\) \}/)
    assert.equal([...body(svc, "publishWeek").matchAll(/\{ where, /g)].length, 2, "les créneaux comptés sont ceux publiés")
    assert.match(body(svc, "copyWeek"), /startAt: \{ gte: src\.from, lt: src\.to \}, \.\.\.inDepartment\(ctx\.companyId, opts\.departmentId\) \}/)
    assert.match(view, /`Publier pour « \$\{department\.name\} »`/)
    assert.match(view, /`Copier pour « \$\{department\.name\} »`/)
  })
})

describe("câblage : PDF du document signé", () => {
  const route = code(read("src/app/api/pdf/contrat-signe/[id]/route.tsx"))
  it("module, identifiant, puis accès : responsable de la société, sinon le salarié pour ses propres documents", () => {
    const flag = route.indexOf("if (!isHrHoursEnabled()) return"), admin = route.indexOf("await resolveHrHoursAccess()"), self = route.indexOf("await resolveHrSelf()"), read_ = route.indexOf("await getSignedDocument(prisma, scope, id)"), render = route.indexOf("await renderToBuffer(")
    assert.ok(flag > 0 && admin > flag && self > admin && read_ > self && render > read_)
    assert.match(route, /if \(admin\.ok\) scope = \{ companyId: admin\.context\.companyId \}/)
    assert.match(route, /scope = \{ companyId: self\.companyId, employeeId: self\.employeeId \}/)
    assert.match(route, /if \(!doc\) return new NextResponse\("Document signé introuvable", \{ status: 404 \}\)/)
    assert.match(route, /"Cache-Control": "private, no-store"/)
    assert.doesNotMatch(route, /searchParams|companyId: (?:id|params)/, "la société ne vient jamais de l'adresse")
  })
  it("lecture : signé seulement, société et salarié dans le filtre, empreinte recalculée", () => {
    const fn = body(code(read("src/lib/hr-hours/staff.service.ts")), "getSignedDocument")
    assert.match(fn, /where: \{ id: signatureId, companyId: scope\.companyId, status: "SIGNED", \.\.\.\(scope\.employeeId \? \{ employeeId: scope\.employeeId \} : \{\}\) \}/)
    assert.match(fn, /if \(!s \|\| !s\.respondedAt \|\| !s\.signerName \|\| hashOf\(s\) !== s\.contentHash\) return null/)
  })
  it("le PDF dit ce qu'est cette signature ; liens de téléchargement sur les documents signés seulement", () => {
    assert.match(read("src/lib/hr-hours/signed-document-pdf.tsx"), /Ce n&apos;est pas une signature qualifiée/)
    for (const [f, v] of [["src/app/(dashboard)/mon-contrat/page.tsx", "s"], ["src/components/hr-hours/EmployeeContractCard.tsx", "r"]] as const) {
      assert.ok(read(f).includes(`{${v}.status === "SIGNED" && <>{" · "}<a href={\`/api/pdf/contrat-signe/\${${v}.id}\`}`), f)
    }
  })
  it("aucune migration dans ce lot", () => {
    assert.deepEqual(readdirSync("prisma/migrations").filter((d) => d > "20261216090000_z" && d < "20261217090000"), [], "aucune migration entre celle du lot 11 et celle du lot 15")
  })
})
