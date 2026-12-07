// Achats, écran d'import d'une facture : rendu statique (le formulaire importe les actions serveur : lancer via
// `npm run test:stock:render`, DATABASE_URL factice). Boutons de la rubrique Achats vérifiés sur la source de la page.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import React, { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime"
import { PurchaseImportForm } from "@/components/stock/PurchaseImportForm"
import { PurchasePrerequisites } from "@/components/stock/PurchasePrerequisites"

// tsconfig "jsx": "preserve" → sous tsx, runtime JSX classique.
;(globalThis as { React?: typeof React }).React = React

const noop = () => {}
const router = { back: noop, forward: noop, refresh: noop, push: noop, replace: noop, prefetch: noop }
const render = (props: Partial<React.ComponentProps<typeof PurchaseImportForm>> = {}) => renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: router },
  createElement(PurchaseImportForm, { warehouses: [{ id: "w1", name: "Dépôt central" }], worksites: [{ id: "c1", name: "Chantier A" }], articles: [{ id: "a1", reference: "PLB-1", designation: "Ciment 25 kg", unit: "sac" }], equipmentEnabled: true, maxLines: 60, ...props })))

describe("écran d'import d'une facture d'achat", () => {
  it("fichier, champs de la facture, dépôt, chantier, une ligne avec ses destinations, bouton de création", () => {
    const html = render()
    assert.match(html, /type="file"[^>]*accept="image\/jpeg,image\/png,image\/webp,application\/pdf"/)
    for (const label of ["Fournisseur *", "N° de facture *", "Montant HT *", "TVA *", "TTC *", "Dépôt de réception *", "Chantier"]) assert.ok(html.includes(label), label)
    assert.ok(html.includes("Dépôt central") && html.includes("Chantier A"))
    assert.ok(html.includes("Dépense seule (ni stock ni matériel)"))
    assert.ok(html.includes("Stock : créer l&#x27;article"))
    assert.ok(html.includes("Matériel : une fiche par unité"))
    assert.ok(html.includes("PLB-1 · Ciment 25 kg (sac)"), "articles hors catalogue proposés")
    assert.ok(html.includes("Créer l&#x27;achat et entrer en stock"))
    assert.ok(html.includes("sa validation comptable reste à faire"))
  })
  it("module Matériel désactivé : la destination Matériel n'est pas proposée", () => {
    assert.ok(!render({ equipmentEnabled: false }).includes("Matériel : une fiche par unité"))
  })
  it("aucun dépôt actif : pas de formulaire, renvoi vers Stock", () => {
    const html = render({ warehouses: [] })
    assert.ok(html.includes("au moins un dépôt actif") && !html.includes("type=\"file\""))
  })
  it("rubrique Achats : « Nouvel achat » mène au bloc de création, « Importer une facture » à l'import ou désactivé avec son explication", () => {
    const page = readFileSync("src/app/(dashboard)/achats/page.tsx", "utf8")
    assert.match(page, /<a href="#nouvel-achat"><Plus className="h-4 w-4" \/> Nouvel achat</)
    assert.match(page, /href="\/achats\/import"><FileUp className="h-4 w-4" \/> Importer une facture</)
    assert.match(page, /disabled aria-describedby="import-indisponible"><FileUp className="h-4 w-4" \/> Importer une facture</)
    assert.match(page, /id="import-indisponible"[^>]*>[^<]*module Comptabilité/)
    assert.match(page, /<Card id="nouvel-achat" className="[^"]*target:ring-2/)
    assert.ok(!page.includes("Il faut au moins un fournisseur actif"), "plus de message sans issue")
    assert.match(page, /<PurchasePrerequisites missingSupplier=\{missingSupplier\} missingWarehouse=\{missingWarehouse\} returnTo="\/achats"/)
  })
})

describe("Achats : ce qu'il manque avant un achat, avec de quoi le créer sur place", () => {
  const html = (props: Partial<React.ComponentProps<typeof PurchasePrerequisites>> = {}) =>
    renderToStaticMarkup(createElement(PurchasePrerequisites, { missingSupplier: true, missingWarehouse: true, returnTo: "/achats", purpose: "créer une commande", ...props }))
  it("ni fournisseur ni dépôt : explication et les deux formulaires de création", () => {
    const h = html()
    assert.ok(h.includes("Avant de créer une commande, il manque un fournisseur et un dépôt."))
    assert.ok(h.includes("Créer le fournisseur") && h.includes("Créer le dépôt"))
    assert.match(h, /name="name"[^>]*placeholder="Nom du fournisseur"|placeholder="Nom du fournisseur"[^>]*name="name"/)
    assert.match(h, /type="hidden" name="retour" value="\/achats"/)
  })
  it("seul le dépôt manque : un seul formulaire, retour sur la page d'origine", () => {
    const h = html({ missingSupplier: false, returnTo: "/achats/import", purpose: "recevoir un achat" })
    assert.ok(h.includes("Avant de recevoir un achat, il manque un dépôt.") && h.includes("Créer le dépôt") && !h.includes("Créer le fournisseur"))
    assert.match(h, /name="retour" value="\/achats\/import"/)
  })
  it("seul le fournisseur manque ; rien ne manque : rien n'est affiché", () => {
    const h = html({ missingWarehouse: false })
    assert.ok(h.includes("il manque un fournisseur.") && !h.includes("Créer le dépôt"))
    assert.equal(html({ missingSupplier: false, missingWarehouse: false }), "")
  })
  it("page d'import sans dépôt : création du dépôt sur place ; retour de création limité aux pages Achats", () => {
    const page = readFileSync("src/app/(dashboard)/achats/import/page.tsx", "utf8")
    assert.match(page, /options\.warehouses\.length === 0\s+\? <PurchasePrerequisites missingSupplier=\{false\} missingWarehouse returnTo="\/achats\/import"/)
    const actions = readFileSync("src/lib/actions/stock.actions.ts", "utf8")
    assert.match(actions, /const RETURN_PATHS = \["\/achats", "\/achats\/import"\] as const/)
    assert.match(actions, /run\(returnPath\(form, "\/stock"\)/)
  })
})
