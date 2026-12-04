/**
 * Centre de connecteurs — règles pures, catalogue fermé de connexions RÉELLES (simulation retirée le 05/12/2026),
 * codes d'erreur sans fuite, aucun module réseau dans le cœur.
 */
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync, readdirSync } from "node:fs"
import { describe, it } from "node:test"
import { CONNECTORS, CONNECTOR_KEYS, connectorByKey, isConnectorKey } from "@/lib/connectors/catalog"
import { canonicalJson, sha256Hex } from "@/lib/connectors/canonical"
import { resolveConnectorAccessCore } from "@/lib/connectors/access"
import { resolveAssistantAccessCore } from "@/lib/assistant/access"
import { CONNECTOR_ERRORS, ConnectorSourceError, LIVE_CONNECTOR_KEYS, SYNC_ERROR_CODES, SYNC_ERROR_LABEL, checkItem, decideUpsert, effectiveMode, parseWatermark, serializeWatermark, toErrorCode } from "@/lib/connectors/connectors.core"
import { LIVE_FIELDS } from "@/lib/integration/connectors/live/live-catalog"
import { isConnectorCenterEnabled } from "@/lib/connectors/connector-feature-flag"

const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n")

describe("catalogue et drapeau", () => {
  it("catalogue fermé de quatre connecteurs, tous dotés d'une vraie connexion ; anciennes clés de simulation refusées", () => {
    assert.deepEqual([...CONNECTOR_KEYS], ["google_calendar", "slack", "shopify", "mailchimp"])
    assert.deepEqual([...CONNECTOR_KEYS].sort(), [...LIVE_CONNECTOR_KEYS].sort(), "tout le catalogue a un adaptateur réel")
    assert.ok(CONNECTORS.every((c) => c.resources.length > 0 && LIVE_FIELDS[c.key] !== undefined))
    assert.equal(isConnectorKey("shopify"), true)
    for (const gone of ["stripe", "meta_ads", "google_ads", "chatgpt", "outlook", "sharepoint", "platform.mail.legacy", "SHOPIFY", "openai"]) assert.equal(isConnectorKey(gone), false, gone)
    const sql = readFileSync("prisma/migrations/20261119120000_v2_lot_f_connectors_assistant/migration.sql", "utf8")
    // Les TROIS listes fermées de la migration (réglages, exécutions, zone de transit) acceptent tout le catalogue.
    const lists = [...sql.matchAll(/"connectorKey" IN \(([^)]+)\)/g)].map((m) => m[1].split(",").map((s) => s.trim().replace(/'/g, "")))
    assert.equal(lists.length, 3)
    for (const inDb of lists) for (const k of CONNECTOR_KEYS) assert.ok(inDb.includes(k), `${k} admis en base`)
  })
  it("simulation retirée : aucun mode ni message de simulation, vestige lu comme « désactivé », aucun double fictif", () => {
    assert.equal(effectiveMode("SIMULATION"), "DISABLED")
    assert.equal(effectiveMode("DISABLED"), "DISABLED")
    assert.equal(effectiveMode("LIVE"), "LIVE")
    assert.ok(Object.values(CONNECTOR_ERRORS).every((m) => !/simulation/i.test(m)))
    assert.ok(!readdirSync("src/lib/connectors").includes("transport.ts"), "double fictif supprimé")
    for (const f of ["src/lib/actions/connector.actions.ts", "src/app/(dashboard)/connecteurs/page.tsx", "src/lib/connectors/connectors.service.ts"]) {
      const c = code(readFileSync(f, "utf8"))
      assert.doesNotMatch(c, /simulationTransport|runConnectorSync|fictitious|Activer la simulation|données fictives/, f)
    }
    const page = code(readFileSync("src/app/(dashboard)/connecteurs/page.tsx", "utf8"))
    assert.doesNotMatch(page, /[Ss]imulation|fictiv/, "l'écran ne parle plus de simulation")
  })
  it("drapeau absent ou différent de « true » ⇒ module désactivé", () => {
    assert.equal(isConnectorCenterEnabled({}), false)
    assert.equal(isConnectorCenterEnabled({ CONNECTOR_CENTER_ENABLED: "1" }), false)
    assert.equal(isConnectorCenterEnabled({ CONNECTOR_CENTER_ENABLED: "true" }), true)
  })
})

describe("accès : deux profils autorisés (ADMIN, SUPER_ADMIN) dans la seule société pilote", () => {
  for (const [name, resolve] of [["connecteurs", resolveConnectorAccessCore], ["assistant", resolveAssistantAccessCore]] as const) {
    it(`${name} : ADMIN et SUPER_ADMIN de la société pilote admis ; autres rôles refusés ; hors cible, sans cible ou sans société MODULE_DISABLED ; sans session UNAUTHENTICATED`, () => {
      for (const role of ["ADMIN", "SUPER_ADMIN"]) {
        assert.deepEqual(resolve("c1", { user: { id: "u1", role, companyId: "c1" } }), { ok: true, context: { userId: "u1", companyId: "c1", role } }, role)
      }
      for (const role of ["TEAM_LEADER", "EMPLOYEE", "CLIENT", null]) {
        assert.deepEqual(resolve("c1", { user: { id: "u1", role, companyId: "c1" } }), { ok: false, reason: "FORBIDDEN" }, String(role))
      }
      for (const companyId of ["c2", " ", " c1", null]) {
        assert.deepEqual(resolve("c1", { user: { id: "u1", role: "SUPER_ADMIN", companyId } }), { ok: false, reason: "MODULE_DISABLED" }, `société ${JSON.stringify(companyId)}`)
      }
      assert.deepEqual(resolve("c1", null), { ok: false, reason: "UNAUTHENTICATED" })
      assert.deepEqual(resolve(null, { user: { id: "u1", role: "ADMIN", companyId: "c1" } }), { ok: false, reason: "MODULE_DISABLED" }, "cible contrôlée avant la session")
    })
  }
})

describe("forme canonique locale au lot F (aucune dépendance au lot D)", () => {
  it("clés triées, sans espaces, entiers sûrs seulement, indéfini refusé ; empreinte SHA-256 du texte canonique", () => {
    assert.equal(canonicalJson({ b: 2, a: "1", c: null, d: [true, { z: 1, y: "é" }] }), '{"a":"1","b":2,"c":null,"d":[true,{"y":"é","z":1}]}')
    assert.throws(() => canonicalJson({ n: 1.5 }), RangeError)
    assert.throws(() => canonicalJson({ u: undefined }), TypeError)
    assert.equal(sha256Hex('{"a":"1"}'), createHash("sha256").update('{"a":"1"}', "utf8").digest("hex"))
    // Pas de normalisation NFC (contrairement à la forme canonique comptable) : la v6 du lot F n'en faisait pas.
    assert.notEqual(canonicalJson({ s: "é" }), canonicalJson({ s: "é" }))
  })
  it("aucun module du lot F n'importe le lot D (réserves) ni la forme canonique comptable", () => {
    const files = [
      ...readdirSync("src/lib/connectors").map((f) => `src/lib/connectors/${f}`), ...readdirSync("src/lib/assistant").map((f) => `src/lib/assistant/${f}`),
      "src/lib/actions/connector.actions.ts", "src/lib/actions/assistant.actions.ts", "src/app/(dashboard)/connecteurs/page.tsx", "src/app/(dashboard)/assistant/page.tsx",
    ]
    for (const f of files) {
      const c = code(readFileSync(f, "utf8"))
      assert.doesNotMatch(c, /@\/lib\/reserves|worksite_reserves|worksiteReserve|reception_reports|@\/lib\/accounting\/engine\/canonical/, f)
    }
  })
})

describe("curseurs", () => {
  const shopify = connectorByKey("shopify")
  it("lecture stricte : ressources du connecteur seulement, curseurs bornés ; sérialisation canonique", () => {
    assert.deepEqual(parseWatermark(shopify, null), {})
    assert.deepEqual(parseWatermark(shopify, '{"orders":"seq:12","customers":"seq:3"}'), { orders: "seq:12", customers: "seq:3" })
    for (const bad of ["{", "[]", "null", '{"payments":"seq:1"}', '{"orders":12}', '{"orders":"seq 1"}', `{"orders":"${"x".repeat(1001)}"}`]) { // LOT-8C : curseurs bornés à 1 000 caractères (jetons Google)
      assert.throws(() => parseWatermark(shopify, bad), (e: unknown) => e instanceof ConnectorSourceError && e.code === "WATERMARK_INVALID", bad)
    }
    assert.equal(serializeWatermark({ orders: "seq:2", customers: "seq:1" }), '{"customers":"seq:1","orders":"seq:2"}')
    assert.equal(serializeWatermark({}), null)
  })
})

describe("éléments reçus et idempotence", () => {
  it("empreinte indépendante de l'ordre des champs ; même contenu ⇒ inchangé, contenu différent ⇒ nouvelle version", () => {
    const a = checkItem({ externalId: "x1", data: { b: 2, a: "1", c: null, d: true } })
    const b = checkItem({ externalId: "x1", data: { d: true, c: null, a: "1", b: 2 } })
    assert.equal(a.hash, b.hash)
    assert.match(a.hash, /^[0-9a-f]{64}$/)
    const c = checkItem({ externalId: "x1", data: { b: 3, a: "1", c: null, d: true } })
    assert.equal(decideUpsert(undefined, a.hash), "created")
    assert.equal(decideUpsert(a.hash, b.hash), "unchanged")
    assert.equal(decideUpsert(a.hash, c.hash), "updated")
  })
  it("refus : identifiant vide, long ou à caractère de contrôle ; champs non scalaires, décimaux, trop nombreux ou trop gros", () => {
    const bad = [
      null, "x", { externalId: "", data: {} }, { externalId: "a".repeat(201), data: {} }, { externalId: "a\nb", data: {} }, { externalId: "a", data: [] },
      { externalId: "a", data: { n: 1.5 } }, { externalId: "a", data: { o: { x: 1 } } }, { externalId: "a", data: { "1bad": 1 } }, { externalId: "a", data: { s: "x".repeat(501) } },
      { externalId: "a", data: Object.fromEntries(Array.from({ length: 41 }, (_, i) => [`f${i}`, i])) },
      { externalId: "a", data: Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`f${i}`, "é".repeat(250)])) },
    ]
    for (const item of bad) assert.throws(() => checkItem(item), (e: unknown) => e instanceof ConnectorSourceError && e.code === "SOURCE_ITEM_INVALID", JSON.stringify(item)?.slice(0, 60))
  })
  it("code d'erreur stable : jamais le message d'une erreur quelconque (qui pourrait contenir un secret)", () => {
    assert.equal(toErrorCode(new Error("token=sk_live_SECRET")), "INTERNAL_ERROR")
    assert.equal(toErrorCode(new ConnectorSourceError("SOURCE_UNAVAILABLE")), "SOURCE_UNAVAILABLE")
    for (const c of SYNC_ERROR_CODES) assert.ok(SYNC_ERROR_LABEL[c].length > 10)
    assert.ok(Object.values(SYNC_ERROR_LABEL).every((l) => !/sk_|token=|secret/i.test(l)))
  })
})

describe("cœur sans réseau", () => {
  it("contrôle statique : aucun module réseau, aucun secret ni variable d'environnement dans le module connecteurs", () => {
    const files = [...readdirSync("src/lib/connectors").map((f) => `src/lib/connectors/${f}`), "src/lib/actions/connector.actions.ts", "src/app/(dashboard)/connecteurs/page.tsx"]
    for (const f of files) {
      const c = code(readFileSync(f, "utf8"))
      assert.doesNotMatch(c, /\bfetch\(|from "node:(?:http|https|net|tls|dgram)"|from "(?:http|https|net|axios|undici|got|node-fetch)"|https?:\/\/|XMLHttpRequest|WebSocket/, f)
      assert.doesNotMatch(c, /credentialsRef|\bconfig\b:\s*true|decrypt\(|encrypt\(/, f)
      if (!f.endsWith("connector-feature-flag.ts")) assert.doesNotMatch(c, /process\.env/, f)
    }
  })
})
