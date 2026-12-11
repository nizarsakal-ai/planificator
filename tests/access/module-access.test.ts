/**
 * Accès délégués par module — logique pure : catalogue, routes, présentation de session, menu.
 */
import assert from "node:assert/strict"
import { describe, it } from "node:test"
import {
  MODULE_CATALOG, MODULE_KEYS, grantableKeysForRole, modulesForRoute, normalizeRoute, parseModuleKeysField, routeGranted,
  sanitizeModuleKeys,
} from "@/lib/access/module-catalog"
import { effectiveRoleForRoute, isDelegatedSession, presentSessionForRoute } from "@/lib/access/module-session"
import { withModuleAccessNavItems } from "@/lib/access/module-nav"
import { getNavItems } from "@/lib/navigation/nav-config"
import { groupNavItems } from "@/lib/navigation/nav-categories"

const ines = { role: "EMPLOYEE", companyId: "c1", moduleGrants: ["factures-clients", "factures-fournisseurs", "employes", "absences"] }

describe("catalogue des modules", () => {
  it("clés uniques, chaque module a un libellé, une catégorie et au moins une entrée de menu", () => {
    assert.equal(new Set(MODULE_KEYS).size, MODULE_KEYS.length)
    for (const m of MODULE_CATALOG) {
      assert.ok(m.label && m.hint && m.category, m.key)
      assert.ok(m.navHrefs.length > 0, m.key)
      for (const r of m.routes) assert.match(r, /^\/[a-z]/, `${m.key} ${r}`)
    }
  })
  it("aucun module n'ouvre l'espace Super Admin ni l'authentification", () => {
    for (const m of MODULE_CATALOG) for (const r of [...m.routes, ...m.navHrefs]) {
      assert.ok(!r.startsWith("/super-admin") && !r.startsWith("/api/auth") && !r.startsWith("/api/cron") && !r.startsWith("/api/admin"), `${m.key} ${r}`)
    }
  })
  it("ne garde que des clés connues, sans doublon", () => {
    assert.deepEqual(sanitizeModuleKeys(["devis", "inconnu", "devis", 3, null]), ["devis"])
    assert.deepEqual(sanitizeModuleKeys("devis"), [])
    assert.deepEqual(parseModuleKeysField('["absences","x"]'), ["absences"])
    assert.deepEqual(parseModuleKeysField("pas du json"), [])
  })
  it("ADMIN : seules les habilitations propres se cochent ; CLIENT et SUPER_ADMIN : rien", () => {
    assert.deepEqual(grantableKeysForRole("ADMIN"), ["documents-rh"])
    // Ticket carburant / péage : d'office pour un ADMIN, cochable pour EMPLOYEE / TEAM_LEADER.
    assert.ok(grantableKeysForRole("TEAM_LEADER").includes("ticket-carburant"))
    assert.deepEqual(grantableKeysForRole("CLIENT"), [])
    assert.deepEqual(grantableKeysForRole("SUPER_ADMIN"), [])
    assert.equal(grantableKeysForRole("EMPLOYEE").length, MODULE_KEYS.length)
  })
})

describe("routes", () => {
  it("retire les groupes de routes", () => {
    assert.equal(normalizeRoute("/(dashboard)/factures/[id]"), "/factures/[id]")
    assert.equal(normalizeRoute("/(dashboard-sans-chargement)/reserves/[worksiteId]"), "/reserves/[worksiteId]")
    assert.equal(normalizeRoute("/api/pdf/facture/[id]"), "/api/pdf/facture/[id]")
  })
  it("rattache pages et API au bon module, sur une frontière de segment", () => {
    assert.deepEqual(modulesForRoute("/(dashboard)/factures/[id]"), ["factures-clients"])
    assert.deepEqual(modulesForRoute("/api/pdf/facture/[id]"), ["factures-clients"])
    assert.deepEqual(modulesForRoute("/api/pdf/bon-commande-fournisseur/[id]"), ["stock-achats"])
    assert.deepEqual(modulesForRoute("/api/pdf/bon-commande/[id]"), ["bons"])
    assert.deepEqual(modulesForRoute("/(dashboard)/comptabilite/fournisseurs/[id]"), ["factures-fournisseurs", "comptabilite"])
    assert.deepEqual(modulesForRoute("/(dashboard)/comptabilite/banque"), ["comptabilite"])
    assert.deepEqual(modulesForRoute("/(dashboard)/pointages"), ["pointages"])
  })
  it("l'espace personnel et les routes inconnues ne relèvent d'aucun module", () => {
    for (const r of ["/(dashboard)/pointage", "/(dashboard)/planning/moi", "/(dashboard)/planning/equipe", "/(dashboard)/profil",
      "/(dashboard)/mes-absences", "/(dashboard)/super-admin/entreprises", "/api/auth/[...nextauth]", "/api/cron/chantiers",
      "/api/hr-documents/[id]/download", "/(dashboard)/factures-fournisseurs", "/api/me/export", "/"]) {
      assert.deepEqual(modulesForRoute(r), [], r)
    }
  })
  it("sans coche ou sans route : jamais d'accès", () => {
    assert.equal(routeGranted("/(dashboard)/factures", []), false)
    assert.equal(routeGranted(null, ["factures-clients"]), false)
    assert.equal(routeGranted("/(dashboard)/factures", ["devis"]), false)
    assert.equal(routeGranted("/(dashboard)/factures", ["factures-clients"]), true)
  })
})

describe("présentation de la session", () => {
  it("ADMIN sur les seules routes des modules cochés", () => {
    assert.equal(effectiveRoleForRoute(ines, "/factures/[id]"), "ADMIN")
    assert.equal(effectiveRoleForRoute(ines, "/comptabilite/fournisseurs"), "ADMIN")
    assert.equal(effectiveRoleForRoute(ines, "/employes/[id]"), "ADMIN")
    assert.equal(effectiveRoleForRoute(ines, "/comptabilite/banque"), "EMPLOYEE")
    assert.equal(effectiveRoleForRoute(ines, "/devis"), "EMPLOYEE")
    assert.equal(effectiveRoleForRoute(ines, "/super-admin/entreprises"), "EMPLOYEE")
    assert.equal(effectiveRoleForRoute(ines, null), "EMPLOYEE")
  })
  it("jamais SUPER_ADMIN, jamais pour un CLIENT, jamais sans société ; ADMIN et SUPER_ADMIN inchangés", () => {
    const all = [...MODULE_KEYS]
    for (const route of ["/factures", "/super-admin/entreprises", "/employes", null]) {
      assert.notEqual(effectiveRoleForRoute({ role: "EMPLOYEE", companyId: "c1", moduleGrants: all }, route), "SUPER_ADMIN")
      assert.equal(effectiveRoleForRoute({ role: "CLIENT", companyId: "c1", moduleGrants: all }, route), "CLIENT")
      assert.equal(effectiveRoleForRoute({ role: "EMPLOYEE", companyId: null, moduleGrants: all }, route), "EMPLOYEE")
      assert.equal(effectiveRoleForRoute({ role: "ADMIN", companyId: "c1", moduleGrants: [] }, route), "ADMIN")
      assert.equal(effectiveRoleForRoute({ role: "SUPER_ADMIN", companyId: "c1", moduleGrants: [] }, route), "SUPER_ADMIN")
    }
  })
  it("garde le rôle réel dans baseRole et ne modifie pas la session d'origine", () => {
    const session = { user: { ...ines, id: "u1" }, expires: "x" }
    const shown = presentSessionForRoute(session, "/factures")
    assert.equal(shown.user.role, "ADMIN")
    assert.equal((shown.user as { baseRole?: string }).baseRole, "EMPLOYEE")
    assert.equal(session.user.role, "EMPLOYEE")
    assert.equal(isDelegatedSession(shown.user), true)
    const plain = presentSessionForRoute(session, "/devis")
    assert.equal(plain.user.role, "EMPLOYEE")
    assert.equal(isDelegatedSession(plain.user), false)
    assert.equal(presentSessionForRoute(null, "/factures"), null)
  })
  it("une session déjà présentée ADMIN retombe sur le rôle réel hors module", () => {
    const shown = presentSessionForRoute({ user: { ...ines, role: "ADMIN", baseRole: "EMPLOYEE" } }, "/devis")
    assert.equal(shown.user.role, "EMPLOYEE")
  })
})

describe("menu", () => {
  const hrefs = (keys: string[]) => withModuleAccessNavItems(getNavItems("EMPLOYEE"), keys).map((i) => i.href)
  it("sans coche : menu inchangé", () => {
    assert.deepEqual(hrefs([]), getNavItems("EMPLOYEE").map((i) => i.href))
  })
  it("ajoute les entrées des modules cochés avant « Mon profil », sans doublon", () => {
    const list = hrefs(["factures-clients", "factures-fournisseurs", "employes", "chantiers"])
    for (const h of ["/factures", "/factures/avoirs", "/comptabilite/fournisseurs", "/employes"]) assert.ok(list.includes(h), h)
    assert.equal(new Set(list).size, list.length)
    assert.equal(list.at(-1), "/profil")
    assert.ok(!list.includes("/devis") && !list.includes("/comptabilite") && !list.includes("/super-admin/entreprises"))
  })
  it("« Mes chantiers » devient « Chantiers » quand le module est coché", () => {
    const items = withModuleAccessNavItems(getNavItems("EMPLOYEE"), ["chantiers"])
    assert.equal(items.find((i) => i.href === "/chantiers")?.label, "Chantiers")
  })
  it("« Comptabilité » cochée : pas de doublon avec le suivi des factures fournisseurs", () => {
    const list = hrefs(["comptabilite", "factures-fournisseurs"])
    assert.ok(list.includes("/comptabilite") && !list.includes("/comptabilite/fournisseurs"))
  })
  it("chaque entrée de module tombe dans une catégorie du menu (jamais « Autres »)", () => {
    const grouped = groupNavItems(withModuleAccessNavItems(getNavItems("EMPLOYEE"), [...MODULE_KEYS]))
    assert.ok(!grouped.categories.some((c) => c.id === "autres"), JSON.stringify(grouped.categories.find((c) => c.id === "autres")?.items.map((i) => i.href)))
    const all = grouped.categories.flatMap((c) => c.items.map((i) => i.href))
    for (const m of MODULE_CATALOG) for (const h of m.navHrefs) {
      if (h === "/comptabilite/fournisseurs") continue
      assert.ok(all.includes(h), `${m.key} ${h}`)
    }
  })
})
