/**
 * Navigation par catégories — rendu statique de la Sidebar, du MobileNav et des catégories (doubles de next/navigation et
 * next-auth/react ; données fictives). Exécution : `node --import tsx --experimental-test-module-mocks --test <fichier>`.
 */
import assert from "node:assert/strict"
import { before, describe, it, mock } from "node:test"
import React, { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import type { Role } from "@prisma/client"

;(globalThis as { React?: typeof React }).React = React

let pathname = "/photos-engins"
type Shell = (props: { user: Record<string, unknown> }) => React.ReactElement
let Sidebar: Shell
let MobileNav: Shell

before(async () => {
  mock.module("next/navigation", { namedExports: { usePathname: () => pathname } })
  mock.module("next-auth/react", { namedExports: { signOut: async () => undefined } })
  ;({ Sidebar } = (await import("@/components/layout/Sidebar")) as unknown as { Sidebar: Shell })
  ;({ MobileNav } = (await import("@/components/layout/MobileNav")) as unknown as { MobileNav: Shell })
})

type NavFlag = "accountingNavVisible" | "billingNavVisible" | "supplierIntakeNavVisible" | "worksitePhotosNavVisible" | "hrDocumentsNavVisible" | "hrDocumentsManageNavVisible"
const user = (role: Role, flags: Partial<Record<NavFlag, boolean>> = {}) =>
  ({ id: "u1", name: "Utilisateur Test", email: "test@example.test", image: null, role, companyId: "c1", ...flags })
const render = (shell: Shell, u: Record<string, unknown>) => renderToStaticMarkup(createElement(shell, { user: u }))
/** Href des liens marqués aria-current="page" (indépendant de l'ordre des attributs). */
const activeLinks = (html: string) => [...html.matchAll(/<a [^>]*>/g)].map((m) => m[0]).filter((a) => a.includes('aria-current="page"')).map((a) => /href="([^"]+)"/.exec(a)![1])
/** Blocs de catégorie : [libellé, aria-expanded, id contrôlé]. */
function headers(html: string): Array<[string, string, string]> {
  return [...html.matchAll(/<button type="button" aria-expanded="(true|false)" aria-controls="([^"]+)"[^>]*>.*?<span class="flex-1 text-left">([^<]+)<\/span>/g)].map((m) => [m[3], m[1], m[2]])
}

describe("Sidebar", () => {
  it("SUPER_ADMIN sur /photos-engins : 7 catégories dans l'ordre, seule « Chantiers & terrain » ouverte, lien actif aria-current", () => {
    pathname = "/photos-engins"
    const html = render(Sidebar, user("SUPER_ADMIN", { billingNavVisible: true, supplierIntakeNavVisible: true, worksitePhotosNavVisible: true }))
    const h = headers(html)
    assert.deepEqual(h.map(([label]) => label), ["Pilotage", "Chantiers &amp; terrain", "Planning", "Équipes &amp; RH", "Commercial", "Finance", "Administration"])
    assert.deepEqual(h.map(([, expanded]) => expanded), ["false", "true", "false", "false", "false", "false", "false"])
    for (const [, expanded, id] of h) assert.match(html, new RegExp(`<ul id="${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"${expanded === "true" ? "" : " hidden=\"\""}`), `liste contrôlée ${id}`)
    assert.deepEqual(activeLinks(html), ["/photos-engins"], "un seul lien actif")
    assert.match(html, /href="\/factures-fournisseurs"/, "entrée fournisseurs existante conservée (Finance)")
    assert.match(html, /aria-label="Menu principal"/)
  })
  it("plus de pied : ni identité, ni « Mon profil », ni Déconnexion, ni Apparence dans le menu (déplacés dans la barre du haut)", () => {
    pathname = "/profil"
    const html = render(Sidebar, user("ADMIN"))
    assert.equal(/Déconnexion|Se déconnecter/.test(html), false)
    assert.equal(html.includes('href="/profil"'), false)
    assert.equal(/role="radiogroup"/.test(html), false)
    assert.equal(html.includes("Utilisateur Test"), false)
    assert.deepEqual(activeLinks(html), [])
    assert.ok(headers(html).every(([, expanded]) => expanded === "false"))
  })
  it("drapeaux absents : aucun lien masqué rendu (Comptabilité, Devis, Fournisseurs, Photos)", () => {
    pathname = "/dashboard"
    const html = render(Sidebar, user("ADMIN"))
    for (const href of ["/comptabilite", "/devis", "/factures/avoirs", "/factures-fournisseurs", "/photos-engins"]) assert.equal(html.includes(`href="${href}"`), false, href)
  })
})

describe("Pastille glissante entre les liens", () => {
  it("rendu serveur : pastille décorative masquée, lien actif peint lui-même la pastille violet pâle, un seul lien actif", () => {
    pathname = "/planning"
    const html = render(Sidebar, user("ADMIN"))
    const sliders = [...html.matchAll(/<span aria-hidden="true" data-nav-slider=""[^>]*>/g)].map((m) => m[0])
    assert.equal(sliders.length, 1, "un curseur par menu")
    assert.match(sliders[0], /opacity-0/, "invisible tant qu'il n'est pas mesuré")
    assert.match(sliders[0], /motion-reduce:transition-none|class="[^"]*pointer-events-none/)
    const active = [...html.matchAll(/<a [^>]*>/g)].map((m) => m[0]).filter((t) => t.includes('aria-current="page"'))
    assert.equal(active.length, 1)
    assert.match(active[0], /data-nav-href="\/planning"/)
    assert.match(active[0], /bg-pf-primary-soft/, "pastille violet pâle sans attendre le curseur")
    assert.match(active[0], /text-pf-primary-ink/)
  })
  it("liens des catégories repérables par le curseur", () => {
    pathname = "/planning"
    const html = render(Sidebar, user("ADMIN"))
    assert.ok((html.match(/data-nav-href="/g) ?? []).length > 5)
  })
})

describe("MobileNav", () => {
  it("EMPLOYEE : mêmes catégories, Photos engins présent si le serveur le rend visible ; tiroir fermé inert et aria-hidden", () => {
    pathname = "/chantiers/42"
    const html = render(MobileNav, user("EMPLOYEE", { worksitePhotosNavVisible: true }))
    assert.deepEqual(headers(html).map(([label, expanded]) => [label, expanded]), [["Pilotage", "false"], ["Chantiers &amp; terrain", "true"], ["Planning", "false"], ["Équipes &amp; RH", "false"]])
    assert.match(html, /href="\/photos-engins"/)
    assert.deepEqual(activeLinks(html), ["/chantiers"], "route de détail : parent actif")
    assert.match(html, /aria-label="Ouvrir le menu" aria-expanded="false"/)
    assert.match(html, /role="dialog" aria-label="Menu de navigation" aria-hidden="true" inert=""/)
    assert.equal(/aria-modal/.test(html), false, "aria-modal seulement quand le tiroir est ouvert")
    assert.match(html, /aria-label="Fermer le menu"/)
  })
  it("identifiants des listes distincts entre Sidebar et MobileNav (useId par instance)", () => {
    pathname = "/planning"
    const ids = (html: string) => headers(html).map(([, , id]) => id)
    const both = renderToStaticMarkup(createElement("div", null, createElement(Sidebar, { user: user("ADMIN") }), createElement(MobileNav, { user: user("ADMIN") })))
    const all = ids(both)
    assert.equal(new Set(all).size, all.length)
  })
})

describe("Barre du haut : bascule Apparence compacte et compte cliquable", () => {
  /** Groupes « Apparence » : boutons radio natifs Clair / Sombre / Terre. */
  const radioGroups = (html: string) => [...html.matchAll(/<div role="radiogroup" aria-labelledby="([^"]+)"[^>]*>(.*?)<\/div><\/div>/g)].map((m) => ({ labelId: m[1], inner: m[2] }))
  it("bascule compacte : un groupe « Apparence » (nom accessible), trois boutons radio à icônes, « Clair » coché au rendu serveur", async () => {
    const { AppearanceSwitcher } = await import("@/components/appearance/AppearanceSwitcher")
    const html = renderToStaticMarkup(createElement(AppearanceSwitcher, { userId: "u1", compact: true }))
    const groups = radioGroups(html)
    assert.equal(groups.length, 1)
    assert.match(html, new RegExp(`id="${groups[0].labelId.replace(/[:]/g, "\\$&")}"[^>]*>Apparence<`), "nom accessible")
    const radios = [...groups[0].inner.matchAll(/<input type="radio"[^>]*>/g)].map((m) => m[0])
    assert.deepEqual(radios.map((r) => /value="(\w+)"/.exec(r)![1]), ["light", "dark", "terre"])
    assert.deepEqual(radios.map((r) => / checked=""/.test(r)), [true, false, false])
    for (const label of ["Clair", "Sombre", "Terre"]) assert.match(groups[0].inner, new RegExp(`class="sr-only">${label}</span>`))
  })
  it("compte : nom de la fiche employé plutôt que l'e-mail, rôle, bouton qui ouvre le menu", async () => {
    const { AccountMenu, accountDisplayName } = await import("@/components/layout/AccountMenu")
    const html = renderToStaticMarkup(createElement(AccountMenu, { user: { role: "ADMIN", email: "contact@societe.test", name: "contact@societe.test", displayName: "Nizar Sakal" } }))
    assert.match(html, /Nizar Sakal/)
    assert.equal(html.includes("contact@societe.test"), false)
    assert.match(html, /Administrateur/)
    assert.match(html, /aria-haspopup="menu"/)
    assert.equal(accountDisplayName({ displayName: null, name: "contact@societe.test", email: "contact@societe.test" }), "contact@societe.test")
    assert.equal(accountDisplayName({ displayName: null, name: "Jeanne Martin", email: "j@m.test" }), "Jeanne Martin")
    assert.equal(accountDisplayName({ displayName: " Paul Durand ", name: null, email: "p@d.test" }), "Paul Durand")
  })
  it("« Documents RH » n'apparaît que si le serveur le rend visible (opérateurs), « Mes documents » de même", () => {
    pathname = "/dashboard"
    const without = render(Sidebar, user("ADMIN"))
    assert.equal(without.includes('href="/rh/documents"'), false)
    assert.equal(without.includes('href="/mes-documents"'), false)
    const own = render(Sidebar, user("EMPLOYEE", { hrDocumentsNavVisible: true }))
    assert.match(own, /href="\/mes-documents"/)
    assert.equal(own.includes('href="/rh/documents"'), false)
    const manage = render(MobileNav, user("ADMIN", { hrDocumentsManageNavVisible: true }))
    assert.match(manage, /href="\/rh\/documents"/)
  })
})
