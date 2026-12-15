import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, it } from "node:test"
import { classifyEmployeeFunction, normalizeText } from "../../src/lib/employes/employes-view"
import { JOB_TITLE_SUGGESTIONS } from "../../src/lib/employes/job-titles"

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..")
const read = (path: string) => readFileSync(join(root, path), "utf8")

describe("postes proposés dans les formulaires employé", () => {
  it("contient les postes historiques et les métiers ajoutés", () => {
    for (const title of [
      "Chef d'équipe", "Technicien monteur", "Cariste", "Assistant responsable", "Électricien",
      "Conducteur de travaux", "Plombier chauffagiste", "Nacelliste", "Conducteur d'engins",
      "Chef(fe) de chantier", "Responsable RH", "Secrétaire", "Assistant(e) de direction",
      "Employé polyvalent", "Chauffeur-monteur", "Peintre", "Plaquiste", "Gros œuvre", "Soudeur",
    ]) {
      assert.ok(JOB_TITLE_SUGGESTIONS.includes(title), `poste manquant : ${title}`)
    }
  })

  it("ne propose aucun doublon, même à la casse et aux accents près, et reste saisissable", () => {
    const normalized = JOB_TITLE_SUGGESTIONS.map(normalizeText)
    assert.equal(new Set(normalized).size, JOB_TITLE_SUGGESTIONS.length)
    for (const title of JOB_TITLE_SUGGESTIONS) {
      assert.equal(title, title.trim())
      assert.ok(title.length >= 3 && title.length <= 60, `longueur inattendue : ${title}`)
    }
  })

  it("se classe comme prévu dans la page Employés", () => {
    const fn = (jobTitle: string) => classifyEmployeeFunction({ jobTitle, leadsTeam: false })
    assert.equal(fn("Chef d'équipe"), "chef")
    assert.equal(fn("Conducteur de travaux"), "conducteur")
    // « Conducteur d'engins » n'est pas un conducteur de travaux.
    assert.equal(fn("Conducteur d'engins"), "autre")
    assert.equal(fn("Technicien monteur"), "technicien")
    assert.equal(fn("Chauffeur-monteur"), "technicien")
    // Un chef de chantier n'est pas compté comme chef d'équipe : la section reste réservée aux chefs d'équipe.
    assert.equal(fn("Chef(fe) de chantier"), "autre")
    for (const title of ["Plombier chauffagiste", "Nacelliste", "Peintre", "Plaquiste", "Gros œuvre", "Soudeur", "Secrétaire", "Responsable RH"]) {
      assert.equal(fn(title), "autre", title)
    }
  })

  it("les deux formulaires lisent la même liste, sans copie locale", () => {
    for (const path of ["src/components/employes/EmployeForm.tsx", "src/components/employes/EmployeEditForm.tsx"]) {
      const source = read(path)
      assert.match(source, /JOB_TITLE_SUGGESTIONS\.map\(/, path)
      assert.doesNotMatch(source, /<option value="/, path)
    }
  })
})
