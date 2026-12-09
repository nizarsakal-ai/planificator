/**
 * Accord de l'utilisateur pour l'IA (Apple 5.1.2) et interrupteur IA de la société (accord de sous-traitance).
 * Données synthétiques, aucune base.
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import { AI_DENIAL_MESSAGES, AiAccessDeniedError, assertAiAccess, checkAiAccess, decideAiAccess, isCompanyAiEnabled } from "@/lib/ai/ai-access"

function fakeDb(opts: { aiEnabled?: boolean | null; consentAt?: Date | null }) {
  const calls: string[] = []
  return {
    calls,
    db: {
      companySettings: {
        findUnique: async () => { calls.push("settings"); return opts.aiEnabled === null || opts.aiEnabled === undefined ? null : { aiEnabled: opts.aiEnabled } },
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
      "src/lib/actions/purchase-import.actions.ts",
      "src/lib/actions/logement.actions.ts",
      "src/lib/vehicules/import-service.ts",
    ]) assert.match(read(f), /checkAiAccess\(/, f)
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
