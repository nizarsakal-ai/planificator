/**
 * Menu « Finance » : « Bons de commande » et « Bons de livraison » entre « Devis » et « Factures », sous la même
 * visibilité que la facturation complète. Drapeau éteint ou menu sans « Factures » ⇒ liste inchangée.
 */
import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { getActiveNavHref, getNavItems, withBillingNavItems, withCommercialDocumentsNavItems } from "@/lib/navigation/nav-config"
import { groupNavItems, navCategoryOf } from "@/lib/navigation/nav-categories"

const finance = (items: ReturnType<typeof getNavItems>) => groupNavItems(items).categories.find((c) => c.id === "finance")?.items.map((i) => i.href) ?? []

describe("documents commerciaux dans « Finance »", () => {
  it("drapeau activé : ordre devis → commande → livraison → facture → avoir", () => {
    const items = withBillingNavItems(getNavItems("ADMIN"), true)
    assert.deepEqual(finance(items), ["/devis", "/bons-de-commande", "/bons-de-livraison", "/factures", "/factures/avoirs"])
    assert.equal(navCategoryOf("/bons-de-commande"), "finance")
    assert.equal(navCategoryOf("/bons-de-livraison"), "finance")
  })
  it("drapeau éteint : liste strictement inchangée", () => {
    const base = getNavItems("ADMIN")
    assert.deepEqual(withBillingNavItems(base, false), base)
    assert.deepEqual(withCommercialDocumentsNavItems(base, false), base)
  })
  it("rôle sans « Factures » : aucune entrée ajoutée ; aucun doublon si rappelée", () => {
    const employee = getNavItems("EMPLOYEE")
    assert.deepEqual(withCommercialDocumentsNavItems(employee, true), employee)
    const once = withCommercialDocumentsNavItems(getNavItems("ADMIN"), true)
    assert.deepEqual(withCommercialDocumentsNavItems(once, true), once)
  })
  it("entrée active sur la fiche d'un bon", () => {
    const items = withCommercialDocumentsNavItems(getNavItems("ADMIN"), true)
    assert.equal(getActiveNavHref(items, "/bons-de-livraison/nouveau"), "/bons-de-livraison")
    assert.equal(getActiveNavHref(items, "/bons-de-commande/abc"), "/bons-de-commande")
  })
})
