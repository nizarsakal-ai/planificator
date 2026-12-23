/**
 * SEO — accueil public, robots.txt, sitemap.xml, noindex des pages de connexion.
 */
process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test"

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import { authorizedCallback } from "@/auth.config"
import { config as middlewareConfig } from "@/middleware"
import robots from "@/app/robots"
import sitemap from "@/app/sitemap"
import { SITE_DESCRIPTION, SITE_NAME, SITE_TITLE, SITE_URL, SITEMAP_PATHS, resolveSiteUrl } from "@/lib/seo/site"

const req = (pathname: string) => ({ nextUrl: new URL(`http://localhost${pathname}`) })
const user = (role: string) => ({ user: { role } })
const firstRule = () => {
  const { rules } = robots()
  return (Array.isArray(rules) ? rules[0] : rules) as { userAgent: string; allow: string[]; disallow: string[] }
}

describe("accueil public", () => {
  it("« / » est accessible sans connexion et avec connexion (la page redirige elle-même)", () => {
    assert.equal(authorizedCallback({ auth: null, request: req("/") }), true)
    assert.equal(authorizedCallback({ auth: user("ADMIN"), request: req("/") }), true)
  })
  it("aucune autre route privée ne s'ouvre : seule la racine exacte est publique", () => {
    for (const path of ["/dashboard", "/mes-chantiers", "/super-admin/entreprises", "/api-docs", "/planning", "//evil"])
      assert.equal(authorizedCallback({ auth: null, request: req(path) }), false, path)
  })
})

describe("robots.txt et sitemap.xml", () => {
  it("le middleware d'authentification ne les intercepte pas ; les pages privées restent protégées", () => {
    const matcher = new RegExp(`^${middlewareConfig.matcher[0]}$`)
    for (const path of ["/robots.txt", "/sitemap.xml"]) assert.equal(matcher.test(path), false, path)
    for (const path of ["/", "/login", "/dashboard", "/robots.txt.bak"]) assert.equal(matcher.test(path), true, path)
  })
  it("robots : explore l'accueil et le légal, ferme l'API et l'application, déclare le plan du site", () => {
    const rule = firstRule()
    assert.equal(rule.userAgent, "*")
    assert.ok(rule.allow.includes("/"))
    for (const path of ["/api/", "/dashboard", "/super-admin", "/mes-chantiers"]) assert.ok(rule.disallow.includes(path), path)
    assert.ok(!rule.disallow.some((p) => p.startsWith("/devis-signature")), "le noindex de /devis-signature doit rester lisible")
    assert.equal(robots().sitemap, `${SITE_URL}/sitemap.xml`)
  })
  it("robots : ne bloque pas les pages de connexion, pour que leur « noindex » reste lisible", () => {
    assert.ok(!firstRule().disallow.some((p) => p.startsWith("/login")))
  })
  it("sitemap : uniquement des URL absolues du domaine canonique, sans page privée ni de connexion", () => {
    const urls = sitemap().map((entry) => entry.url)
    assert.equal(urls.length, SITEMAP_PATHS.length)
    assert.ok(urls.includes(SITE_URL))
    for (const url of urls) {
      assert.ok(url.startsWith("https://"), url)
      assert.ok(!/login|dashboard|super-admin|mes-chantiers|api/.test(url), url)
    }
  })
})

describe("adresse publique du site", () => {
  it("une variable absente, vide ou mal formée retombe sur le domaine canonique (jamais d'exception)", () => {
    for (const raw of [undefined, "", "   ", "foo", "www.planificatorpro.fr", "javascript:alert(1)", "ftp://x.fr"])
      assert.equal(resolveSiteUrl(raw), "https://www.planificatorpro.fr", String(raw))
  })
  it("une valeur valide est ramenée à son origine (sans slash final ni chemin)", () => {
    assert.equal(resolveSiteUrl("https://exemple.fr/"), "https://exemple.fr")
    assert.equal(resolveSiteUrl("https://exemple.fr/chemin?x=1"), "https://exemple.fr")
  })
  it("le JSON-LD de l'accueil échappe « < » (aucun </script> possible)", () => {
    assert.ok(readFileSync("src/app/page.tsx", "utf8").includes('JSON.stringify(STRUCTURED_DATA).replace(/</g, "\\\\u003c")'))
  })
})

describe("métadonnées", () => {
  it("le nom, le titre et la description portent « Planificator Pro »", () => {
    assert.equal(SITE_NAME, "Planificator Pro")
    assert.match(SITE_TITLE, /Planificator Pro/)
    assert.match(SITE_DESCRIPTION, /Planificator Pro/)
    assert.ok(SITE_DESCRIPTION.length <= 200)
  })
  it("l'accueil déclare titre absolu, canonical, Open Graph et données structurées", () => {
    const page = readFileSync("src/app/page.tsx", "utf8")
    assert.match(page, /title: \{ absolute: SITE_TITLE \}/)
    assert.match(page, /alternates: \{ canonical: "\/" \}/)
    assert.match(page, /openGraph:/)
    assert.match(page, /application\/ld\+json/)
    assert.doesNotMatch(page, /aggregateRating|offers/)
  })
  it("le layout racine fixe metadataBase (canonical absolu sur www)", () => {
    assert.match(readFileSync("src/app/layout.tsx", "utf8"), /metadataBase: new URL\(SITE_URL\)/)
    assert.equal(new URL(SITE_URL).hostname, "www.planificatorpro.fr")
  })
  it("connexion, inscription, invitation et réinitialisation sont en noindex via le layout (auth)", () => {
    assert.match(readFileSync("src/app/(auth)/layout.tsx", "utf8"), /robots: \{ index: false, follow: false \}/)
  })
})

// Planificator Pilote, lot S5 : page de vente publique.
describe("page de vente /pilote", () => {
  it("publique connecté ou non, exactement « /pilote »", () => {
    assert.equal(authorizedCallback({ auth: null, request: req("/pilote") }), true)
    assert.equal(authorizedCallback({ auth: user("ADMIN"), request: req("/pilote") }), true)
    for (const path of ["/pilote/x", "/pilotes", "/abonnements-pilote"]) assert.equal(authorizedCallback({ auth: null, request: req(path) }), false, path)
  })
  it("au plan du site et ouverte aux robots ; liée depuis l'accueil", () => {
    assert.ok((SITEMAP_PATHS as readonly string[]).includes("/pilote"))
    assert.ok(firstRule().allow.includes("/pilote"))
    assert.match(readFileSync("src/app/page.tsx", "utf8"), /<Link href="\/pilote"/)
  })
  it("ne promet ni comptabilité ni bulletins ; mention de la maquette ; aucune adresse de contact écrite en dur", () => {
    const page = readFileSync("src/app/pilote/page.tsx", "utf8")
    assert.match(page, /Nous ne tenons pas votre comptabilité et ne faisons pas vos bulletins de paie/)
    assert.match(page, /Sans engagement de durée, résiliable chaque mois\./)
    assert.doesNotMatch(page, /[a-z]+@planificatorpro\.fr/, "adresse fournie par le réglage PILOT_CONTACT_EMAIL")
    assert.equal(page.split("{contact && ").length - 1, 3, "les deux boutons et la ligne d'adresse sont masqués sans réglage")
    for (const price of ["190 €", "9 €", "140 €", "390 €", "290 € HT"]) assert.ok(page.includes(price), price)
  })
})
