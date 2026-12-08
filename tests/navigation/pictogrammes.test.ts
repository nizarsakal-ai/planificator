/**
 * Pictogrammes pleins du menu (charte graphique) : chaque entrée cartographiée dans une catégorie a son dessin, et le
 * repli garde l'icône d'origine d'une entrée inconnue. Exécution : `node --import tsx --test <fichier>`.
 */
import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { ADRESSES_AVEC_PICTOGRAMME, pictogrammeCategorie, pictogrammeEntree } from "@/components/icons/pictogrammes"
import { NAV_CATEGORY_DEFINITIONS, NAV_FALLBACK_CATEGORY, NAV_FOOTER_HREFS } from "@/lib/navigation/nav-categories"

describe("Pictogrammes du menu", () => {
  it("chaque adresse rattachée à une catégorie ou au pied a un pictogramme plein", () => {
    const couvertes = new Set(ADRESSES_AVEC_PICTOGRAMME)
    const attendues = [...NAV_CATEGORY_DEFINITIONS.flatMap((c) => c.hrefs), ...NAV_FOOTER_HREFS]
    assert.deepEqual(attendues.filter((href) => !couvertes.has(href)), [])
  })
  it("chaque catégorie, repli compris, a un pictogramme plein", () => {
    const Origine = () => null
    for (const { id } of [...NAV_CATEGORY_DEFINITIONS, NAV_FALLBACK_CATEGORY]) assert.notEqual(pictogrammeCategorie({ id, icon: Origine }), Origine, id)
  })
  it("entrée ou catégorie inconnue : l'icône d'origine est conservée", () => {
    const Origine = () => null
    assert.equal(pictogrammeEntree({ href: "/adresse-inconnue", icon: Origine }), Origine)
    assert.equal(pictogrammeCategorie({ id: "inconnue", icon: Origine }), Origine)
  })
})
