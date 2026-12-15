/**
 * Accord de l'utilisateur pour l'IA (Apple 5.1.2) et interrupteur IA de la société (accord de sous-traitance).
 * Données synthétiques, aucune base.
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import { AI_CONSENT_VERSION, AI_DENIAL_MESSAGES, AiAccessDeniedError, assertAiAccess, checkAiAccess, decideAiAccess, hasCompanyAiConsent, isCompanyAiEnabled } from "@/lib/ai/ai-access"

function fakeDb(opts: { aiEnabled?: boolean | null; consentAt?: Date | null; onBehalf?: { at: Date | null; version: string | null } }) {
  const calls: string[] = []
  return {
    calls,
    db: {
      companySettings: {
        findUnique: async () => { calls.push("settings"); return opts.aiEnabled === null || opts.aiEnabled === undefined ? null : { aiEnabled: opts.aiEnabled, aiConsentOnBehalfAt: opts.onBehalf?.at ?? null, aiConsentOnBehalfVersion: opts.onBehalf?.version ?? null } },
      },
      user: {
        findUnique: async () => { calls.push("user"); return { aiConsentAt: opts.consentAt ?? null } },
      },
    } as never,
  }
}

describe("règle d'accès à l'IA", () => {
  it("société coupée : refus, même avec l'accord de l'utilisateur", () => {
    const r = decideAiAccess({ companyAiEnabled: false, userConsentAt: new Date(), requireUserConsent: true })
    assert.deepEqual(r, { ok: false, code: "AI_DISABLED_FOR_COMPANY", message: AI_DENIAL_MESSAGES.AI_DISABLED_FOR_COMPANY })
  })
  it("sans réglage enregistré, la société autorise l'IA", () => {
    assert.deepEqual(decideAiAccess({ companyAiEnabled: null, requireUserConsent: false }), { ok: true })
  })
  it("utilisateur sans accord : refus avec le message qui renvoie vers Mon profil", () => {
    const r = decideAiAccess({ companyAiEnabled: true, userConsentAt: null, requireUserConsent: true })
    assert.equal(r.ok, false)
    if (!r.ok) { assert.equal(r.code, "AI_CONSENT_REQUIRED"); assert.match(r.message, /Mon profil/) }
  })
  it("utilisateur avec accord et société autorisée : permis", () => {
    assert.deepEqual(decideAiAccess({ companyAiEnabled: true, userConsentAt: new Date(), requireUserConsent: true }), { ok: true })
  })
})

describe("accord collectif de la société", () => {
  it("absent par défaut : l'accord de l'utilisateur reste exigé", () => {
    assert.equal(decideAiAccess({ companyAiEnabled: true, userConsentAt: null, requireUserConsent: true }).ok, false)
    assert.equal(hasCompanyAiConsent(null), false)
    assert.equal(hasCompanyAiConsent({ aiConsentOnBehalfAt: null, aiConsentOnBehalfVersion: null }), false)
  })
  it("enregistré pour la version courante : l'utilisateur n'a rien à accepter", () => {
    assert.deepEqual(decideAiAccess({ companyAiEnabled: true, companyConsentOnBehalf: true, userConsentAt: null, requireUserConsent: true }), { ok: true })
  })
  it("l'accord collectif ne rouvre pas une IA coupée par la société", () => {
    const r = decideAiAccess({ companyAiEnabled: false, companyConsentOnBehalf: true, userConsentAt: null, requireUserConsent: true })
    assert.equal(r.ok, false)
    if (!r.ok) assert.equal(r.code, "AI_DISABLED_FOR_COMPANY")
  })
  it("un accord donné pour une ancienne version du texte ne vaut plus", () => {
    assert.equal(hasCompanyAiConsent({ aiConsentOnBehalfAt: new Date(), aiConsentOnBehalfVersion: "2020-01-01" }), false)
    assert.equal(hasCompanyAiConsent({ aiConsentOnBehalfAt: new Date(), aiConsentOnBehalfVersion: AI_CONSENT_VERSION }), true)
  })
  it("contrôle en base : accord collectif valide, utilisateur sans accord individuel", async () => {
    const ok = fakeDb({ aiEnabled: true, consentAt: null, onBehalf: { at: new Date(), version: AI_CONSENT_VERSION } })
    assert.equal((await checkAiAccess(ok.db, { companyId: "c1", userId: "u1" })).ok, true)
    const stale = fakeDb({ aiEnabled: true, consentAt: null, onBehalf: { at: new Date(), version: "2020-01-01" } })
    assert.equal((await checkAiAccess(stale.db, { companyId: "c1", userId: "u1" })).ok, false)
  })
  it("retrait explicite de l'utilisateur : il reste exclu malgré l'accord collectif", () => {
    const r = decideAiAccess({ companyAiEnabled: true, companyConsentOnBehalf: true, userConsentAt: null, userOptedOut: true, requireUserConsent: true })
    assert.equal(r.ok, false)
    if (!r.ok) assert.equal(r.code, "AI_CONSENT_REQUIRED")
    assert.deepEqual(decideAiAccess({ companyAiEnabled: true, companyConsentOnBehalf: true, userOptedOut: true, requireUserConsent: false }), { ok: true })
  })
  it("migration additive : colonnes facultatives sans valeur par défaut", () => {
    const sql = readFileSync("prisma/migrations/20261225090000_ai_consent_on_behalf/migration.sql", "utf8").split("\n").filter((l) => !l.startsWith("--")).join("\n")
    assert.doesNotMatch(sql, /\bDROP\b|\bUPDATE\b|\bDELETE\b|\bRENAME\b|DEFAULT/i)
    assert.match(sql, /ADD COLUMN "aiConsentOnBehalfAt" TIMESTAMP\(3\);/)
    assert.match(sql, /ADD COLUMN "aiConsentOnBehalfBy" TEXT;/)
    assert.match(sql, /ADD COLUMN "aiConsentOnBehalfVersion" TEXT;/)
    assert.match(sql, /ALTER TABLE "users" ADD COLUMN "aiOptOutAt" TIMESTAMP\(3\);/)
  })
})

describe("contrôle en base", () => {
  it("sans utilisateur (tâche automatique) : seule la société compte, l'utilisateur n'est pas lu", async () => {
    const { db, calls } = fakeDb({ aiEnabled: true })
    assert.deepEqual(await checkAiAccess(db, { companyId: "c1" }), { ok: true })
    assert.deepEqual(calls, ["settings"])
    const off = fakeDb({ aiEnabled: false })
    assert.equal((await checkAiAccess(off.db, { companyId: "c1" })).ok, false)
  })
  it("avec utilisateur : l'accord est exigé", async () => {
    assert.equal((await checkAiAccess(fakeDb({ aiEnabled: true, consentAt: null }).db, { companyId: "c1", userId: "u1" })).ok, false)
    assert.equal((await checkAiAccess(fakeDb({ aiEnabled: null, consentAt: new Date() }).db, { companyId: "c1", userId: "u1" })).ok, true)
  })
  it("assertAiAccess lève une erreur au message lisible", async () => {
    await assert.rejects(() => assertAiAccess(fakeDb({ aiEnabled: false }).db, { companyId: "c1" }), (e: unknown) => e instanceof AiAccessDeniedError && e.code === "AI_DISABLED_FOR_COMPANY")
  })
  it("isCompanyAiEnabled : vrai par défaut, faux seulement si coupé", async () => {
    assert.equal(await isCompanyAiEnabled(fakeDb({ aiEnabled: null }).db, "c1"), true)
    assert.equal(await isCompanyAiEnabled(fakeDb({ aiEnabled: false }).db, "c1"), false)
  })
})

describe("branchement des appels à l'IA", () => {
  const read = (f: string) => readFileSync(f, "utf8")
  it("chaque point d'entrée utilisateur vérifie l'accès avant d'appeler l'IA", () => {
    for (const f of [
      "src/app/api/assistant/copilote/route.ts",
      "src/lib/acquisition/assistant/consultation-summary.action.ts",
      "src/lib/accounting/c5/supplier-invoice.service.ts",
      "src/lib/invoice-import/import.service.ts",
      "src/lib/actions/accounting-c5.actions.ts",
      "src/lib/actions/logement.actions.ts",
      "src/lib/vehicules/import-service.ts",
    ]) assert.match(read(f), /checkAiAccess\(/, f)
  })
  it("import d'une facture d'achat : un seul envoi, par l'extraction comptable qui vérifie l'accès", () => {
    const src = read("src/lib/actions/purchase-import.actions.ts")
    assert.match(src, /extractSupplierInvoice\(/)
    assert.doesNotMatch(src, /messages\.create|new Anthropic|getInvoiceLinesReader/)
  })
  it("l'assistant vérifie l'accès avant le quota et avant le modèle", () => {
    const src = read("src/app/api/assistant/copilote/route.ts")
    assert.ok(src.indexOf("checkAiAccess(") < src.indexOf("reserveCopilotRequest("))
    assert.ok(src.indexOf("checkAiAccess(") < src.indexOf("runCopilot("))
  })
  it("les traitements automatiques respectent l'interrupteur de la société", () => {
    assert.match(read("src/app/api/cron/gmail-scan/route.ts"), /isCompanyAiEnabled\(prisma, conn\.companyId\)/)
    assert.match(read("src/app/api/booking/agent/route.ts"), /isCompanyAiEnabled/)
    assert.match(read("src/lib/acquisition/extraction/extraction-cron.selection.repository.ts"), /"aiEnabled" = false/)
  })
  it("migration additive : deux colonnes facultatives et un interrupteur vrai par défaut", () => {
    const sql = read("prisma/migrations/20261217090000_ai_consent_company_switch/migration.sql").split("\n").filter((l) => !l.startsWith("--")).join("\n")
    assert.doesNotMatch(sql, /\bDROP\b|\bUPDATE\b|\bDELETE\b|\bRENAME\b/i)
    assert.match(sql, /ADD COLUMN "aiConsentAt" TIMESTAMP\(3\);/)
    assert.match(sql, /ADD COLUMN "aiConsentVersion" TEXT;/)
    assert.match(sql, /ADD COLUMN "aiEnabled" BOOLEAN NOT NULL DEFAULT true;/)
  })
})
