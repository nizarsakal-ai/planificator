/** Heures RH, lot 17 : équipe et chef d'équipe dans l'import Excel des salariés (règle pure et câblage). */
import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
import { describe, it } from "node:test"
import { IMPORT_COLUMNS, parseTeamLead, planImportTeams, teamKey, validateImportRows } from "@/lib/hr-hours/comfort.core"

const read = (p: string) => readFileSync(p, "utf8")
const HEADER = IMPORT_COLUMNS.map((c) => c.label)
const base = ["Ana", "Martin", "ana@exemple.fr", "", "", "", "", "", "", ""]
const one = (team: string, lead: string) => { const r = validateImportRows(HEADER, [[...base, team, lead]]); assert.ok(r.ok); return (r as Extract<typeof r, { ok: true }>).value[0] }
const plan = (rows: [number, string, "oui" | ""][], existing: { name: string; active: boolean }[] = []) => {
  const p = planImportTeams(rows.map(([line, team, teamLead]) => ({ line, team, teamLead })), existing)
  return { errors: Object.fromEntries(p.errors), notes: Object.fromEntries(p.notes) }
}

describe("colonnes Équipe et Chef de l'équipe", () => {
  it("deux colonnes facultatives, après celles du contrat ; anciens fichiers toujours lus", () => {
    assert.deepEqual(HEADER.slice(10), ["Équipe", "Chef de l'équipe"])
    assert.ok(IMPORT_COLUMNS.slice(10).every((c) => !c.required))
    const old = validateImportRows(HEADER.slice(0, 10), [base])
    assert.ok(old.ok)
    assert.deepEqual([(old as Extract<typeof old, { ok: true }>).value[0].team, (old as Extract<typeof old, { ok: true }>).value[0].teamLead, (old as Extract<typeof old, { ok: true }>).value[0].errors], ["", "", []])
  })
  it("titres reconnus sans accents ni casse", () => {
    const r = validateImportRows(["prenom", "NOM", "email", "equipe", "chef d'equipe"], [["Ana", "Martin", "ana@exemple.fr", "Nord", "OUI"]])
    assert.ok(r.ok)
    assert.deepEqual([(r as Extract<typeof r, { ok: true }>).value[0].team, (r as Extract<typeof r, { ok: true }>).value[0].teamLead], ["Nord", "oui"])
  })
  it("« Chef de l'équipe » : oui ou non, sous plusieurs formes ; autre valeur refusée", () => {
    for (const v of ["oui", "Oui", "x", "1", "vrai", "yes"]) assert.equal(parseTeamLead(v), "oui", v)
    for (const v of ["", "non", "NON", "0", "faux", "no", " "]) assert.equal(parseTeamLead(v), "", v)
    for (const v of ["peut-être", "2", "chef adjoint"]) assert.equal(parseTeamLead(v), null, v)
    assert.deepEqual(one("Nord", "bof").errors, ["Chef de l'équipe : « oui » ou « non » attendu"])
  })
  it("chef sans équipe refusé ; nom d'équipe borné à 50 caractères ; espaces resserrés", () => {
    assert.deepEqual(one("", "oui").errors, ["Chef de l'équipe : indiquez le nom de l'équipe"])
    assert.deepEqual(one("E".repeat(51), "").errors, ["Équipe : nom trop long (50 caractères au plus)"])
    assert.equal(one("  Équipe   Nord ", "non").team, "Équipe Nord")
  })
  it("nom d'équipe comparé sans casse, accents ni espaces superflus", () => {
    assert.equal(teamKey(" ÉQUIPE  nord"), teamKey("equipe Nord"))
  })
})

describe("rattachement aux équipes", () => {
  const existing = [{ name: "Équipe Nord", active: true }, { name: "Ancienne", active: false }, { name: "Sud", active: true }, { name: "sud", active: true }]
  it("équipe existante : la ligne la rejoint ; son chef ne change pas par import", () => {
    assert.deepEqual(plan([[2, "equipe nord", ""], [3, "Équipe Nord", "oui"]], existing), {
      errors: { 3: "Équipe : « Équipe Nord » a déjà un chef ; il se change depuis Équipes" },
      notes: { 2: "Rejoint l'équipe « Équipe Nord »" },
    })
  })
  it("équipe archivée ou nom porté par plusieurs équipes : ligne refusée", () => {
    assert.deepEqual(plan([[2, "Ancienne", ""], [3, "SUD", ""]], existing).errors, {
      2: "Équipe : « Ancienne » est archivée ; réactivez-la depuis Équipes",
      3: "Équipe : plusieurs équipes s'appellent « SUD » ; renommez-les depuis Équipes",
    })
  })
  it("équipe nouvelle : créée par la ligne de son chef, rejointe par les autres lignes, même placées avant", () => {
    assert.deepEqual(plan([[2, "Est", ""], [3, "Est", "oui"], [4, "est", ""]]), {
      errors: {},
      notes: { 3: "Crée l'équipe « Est » et la dirige", 2: "Rejoint l'équipe « Est » (créée par la ligne 3)", 4: "Rejoint l'équipe « est » (créée par la ligne 3)" },
    })
  })
  it("équipe nouvelle sans chef dans le fichier : refusée ; deux chefs : le second refusé", () => {
    assert.deepEqual(plan([[2, "Ouest", ""]]).errors, { 2: "Équipe : « Ouest » n'existe pas ; créez-la depuis Équipes ou indiquez son chef dans le fichier" })
    assert.deepEqual(plan([[2, "Est", "oui"], [3, "EST", "oui"]]).errors, { 3: "Équipe : « EST » est déjà dirigée par la ligne 2" })
  })
  it("ligne sans équipe : ni erreur ni note", () => {
    assert.deepEqual(plan([[2, "", ""]]), { errors: {}, notes: {} })
  })
})

describe("câblage", () => {
  const actions = read("src/lib/actions/hr-import.actions.ts")
  const service = read("src/lib/hr-hours/comfort.service.ts")
  it("aperçu et confirmation appliquent la règle des équipes sur les lignes prêtes, d'après les équipes de la société", () => {
    const preview = actions.slice(actions.indexOf("export async function previewEmployeeImportAction"), actions.indexOf("export async function confirmEmployeeImportAction"))
    const confirm = actions.slice(actions.indexOf("export async function confirmEmployeeImportAction"))
    for (const b of [preview, confirm]) assert.match(b, /planImportTeams\(checked\.value\.filter\(\(r\) => r\.errors\.length === 0 && !known\.has\(r\.email\)\), await companyTeams\(prisma, ctx\.companyId\)\)/)
    assert.ok(confirm.indexOf("planImportTeams") < confirm.indexOf("importEmployees("), "règle recontrôlée avant la création")
  })
  it("service : chefs créés d'abord, règle recontrôlée dans la transaction de la ligne, équipes de la société seulement", () => {
    assert.match(service, /const ordered = \[\.\.\.rows\]\.sort\(/)
    assert.match(service, /for \(const row of ordered\)/)
    assert.match(service, /if \(row\.team\) teamNote = await joinImportTeam\(tx, ctx, row, profile\.id\)/)
    const join = service.slice(service.indexOf("async function joinImportTeam"), service.indexOf("export type ImportOutcome"))
    assert.match(join, /planImportTeams\(\[row\], teams\)/)
    assert.match(join, /tx\.team\.create\(\{ data: \{ name: row\.team, color: "#0f3460", companyId: ctx\.companyId, leaderId: employeeId \}/)
    assert.match(join, /role: "EMPLOYEE" \}, data: \{ role: "TEAM_LEADER" \}/)
    assert.match(service, /where: \{ companyId \}, take: 1000/)
    assert.match(service, /return out\.sort\(\(a, b\) => a\.line - b\.line\)/)
  })
  it("le formulaire renvoie l'équipe ; modèle et page d'aide à jour ; aucune migration", () => {
    assert.match(read("src/components/hr-hours/EmployeeImportForm.tsx"), /hourlyRate, team, teamLead \}\) => \(\{ [^)]*hourlyRate, team, teamLead \}\)/)
    assert.match(read("src/lib/hr-hours/employee-import-xlsx.ts"), /"12,50", "Équipe Nord", "oui"\]/)
    assert.match(read("src/app/(dashboard)/planning-horaire/import/page.tsx"), /Le chef d&apos;une équipe existante ne change jamais par import/)
    // Le lot 17 n'a ajouté aucune migration : rien entre celle du lot 16 et celle du lot 18.
    const all = readdirSync("prisma/migrations").filter((d) => /^\d{14}_/.test(d)).sort()
    const from = all.indexOf("20261218090000_hr_staff_message_edit_delete")
    assert.ok(from >= 0)
    assert.deepEqual(all.slice(from + 1).filter((d) => !d.endsWith("_hr_staff_message_attachments") && !d.endsWith("_hr_payroll_complementary_25") && !d.endsWith("_hr_hours_convention_rules") && !d.endsWith("_hr_hours_night_holidays") && !d.endsWith("_hr_signature_attestation") && !d.endsWith("_hr_signature_due_date") && !d.endsWith("_hr_hours_annual_quota") && /_hr_/.test(d)), []) // les migrations hors heures RH (stockage OVH…) ne comptent pas
  })
})
