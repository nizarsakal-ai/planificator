/**
 * Signature du contrat avec code (13/12/2026) — logique pure et câblage : drapeau éteint par défaut, code à 6 chiffres,
 * empreinte salée, expiration, essais, limite d'envoi, masquage de l'adresse, droit de contresigner, délai de remise du
 * CDD (2 jours ouvrables, art. L1242-13), et jamais de code dans un journal.
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import {
  COUNTERSIGN_ERRORS, OTP_ERRORS, OTP_MAX_ATTEMPTS, OTP_TTL_MS, cddDeliveryCheck, cddDeliveryDeadline, cddDeliveryMessage, codeMatches, codeUsable, deliveryMailContent, generateCode, generateSalt, hashCode,
  isContractSignatureOtpEnabled, isWorkingDay, maskEmail, methodOf, normalizeCode, otpExpiresAt, otpMailContent, partiesState, planCountersign, resendAllowed, wrongCodeMessage,
} from "@/lib/hr-hours/contract-signature.core"

const read = (p: string) => readFileSync(p, "utf8")
const day = (s: string) => new Date(`${s}T00:00:00.000Z`)
const T0 = new Date("2026-12-14T09:00:00Z")

describe("drapeau", () => {
  it("éteint sauf CONTRACT_SIGNATURE_OTP_ENABLED=true", () => {
    assert.equal(isContractSignatureOtpEnabled({}), false)
    assert.equal(isContractSignatureOtpEnabled({ CONTRACT_SIGNATURE_OTP_ENABLED: "1" }), false)
    assert.equal(isContractSignatureOtpEnabled({ CONTRACT_SIGNATURE_OTP_ENABLED: "TRUE" }), false)
    assert.equal(isContractSignatureOtpEnabled({ CONTRACT_SIGNATURE_OTP_ENABLED: "true" }), true)
  })
})

describe("code à usage unique", () => {
  it("6 chiffres, tirés au hasard", () => {
    const codes = new Set(Array.from({ length: 200 }, () => generateCode()))
    for (const c of codes) assert.match(c, /^\d{6}$/)
    assert.ok(codes.size > 150)
  })
  it("empreinte : stable, différente selon le sel, le document et le secret ; jamais le code en clair", () => {
    const salt = generateSalt()
    assert.match(salt, /^[0-9a-f]{32}$/)
    const h = hashCode("123456", salt, "sig1", "secret")
    assert.match(h, /^[0-9a-f]{64}$/)
    assert.ok(!h.includes("123456"))
    assert.equal(hashCode("123456", salt, "sig1", "secret"), h)
    assert.notEqual(hashCode("123456", generateSalt(), "sig1", "secret"), h)
    assert.notEqual(hashCode("123456", salt, "sig2", "secret"), h)
    assert.notEqual(hashCode("123456", salt, "sig1", "autre"), h)
    assert.equal(codeMatches("123456", salt, "sig1", h, "secret"), true)
    assert.equal(codeMatches("123457", salt, "sig1", h, "secret"), false)
    assert.equal(codeMatches("123456", salt, "sig1", "abcd", "secret"), false)
  })
  it("saisie : 6 chiffres, espaces tolérés", () => {
    assert.equal(normalizeCode("123 456"), "123456")
    assert.equal(normalizeCode(" 012345 "), "012345")
    for (const bad of ["", "12345", "1234567", "12a456", "１２３４５６"]) assert.equal(normalizeCode(bad), null, bad)
  })
  it("valable 10 minutes, 5 essais, une seule fois", () => {
    assert.equal(OTP_TTL_MS, 600_000)
    assert.equal(OTP_MAX_ATTEMPTS, 5)
    const exp = otpExpiresAt(T0)
    assert.equal(exp.getTime() - T0.getTime(), 600_000)
    assert.deepEqual(codeUsable({ expiresAt: exp, attempts: 0, consumedAt: null }, T0), { ok: true })
    assert.deepEqual(codeUsable({ expiresAt: exp, attempts: 4, consumedAt: null }, new Date(exp.getTime() - 1)), { ok: true })
    assert.deepEqual(codeUsable({ expiresAt: exp, attempts: 0, consumedAt: null }, exp), { ok: false, error: OTP_ERRORS.expired })
    assert.deepEqual(codeUsable({ expiresAt: exp, attempts: 5, consumedAt: null }, T0), { ok: false, error: OTP_ERRORS.tooMany })
    assert.deepEqual(codeUsable({ expiresAt: exp, attempts: 1, consumedAt: T0 }, T0), { ok: false, error: OTP_ERRORS.noCode })
    assert.deepEqual(codeUsable(null, T0), { ok: false, error: OTP_ERRORS.noCode })
    assert.match(wrongCodeMessage(1), /Il reste 4 essais/)
    assert.match(wrongCodeMessage(4), /Il reste 1 essai\./)
    assert.equal(wrongCodeMessage(5), OTP_ERRORS.tooMany)
  })
  it("envoi : une minute entre deux codes, cinq par heure", () => {
    const ago = (s: number) => new Date(T0.getTime() - s * 1000)
    assert.deepEqual(resendAllowed([], T0), { ok: true })
    assert.deepEqual(resendAllowed([ago(30)], T0), { ok: false, error: OTP_ERRORS.resendTooSoon })
    assert.deepEqual(resendAllowed([ago(60)], T0), { ok: true })
    assert.deepEqual(resendAllowed([ago(61), ago(600), ago(1200), ago(1800), ago(2400)], T0), { ok: false, error: OTP_ERRORS.resendHourly })
    assert.deepEqual(resendAllowed([ago(61), ago(600), ago(1200), ago(1800), ago(3601)], T0), { ok: true })
  })
  it("adresse masquée à l'écran", () => {
    assert.equal(maskEmail("leo.petit@exemple.fr"), "l•••@exemple.fr")
    assert.equal(maskEmail("sans-arobase"), "•••")
    assert.equal(maskEmail(""), "")
    assert.equal(maskEmail(null), "")
  })
  it("e-mail du code : le code et la société, objet sur une ligne ; e-mail de remise sans code", () => {
    const m = otpMailContent("042317", "Atelier\r\nBcc: x@y.z")
    assert.doesNotMatch(m.subject, /[\r\n]/)
    assert.match(m.text, /042317/)
    assert.match(m.text, /10 minutes/)
    const d = deliveryMailContent("Atelier", "https://e.fr/api/pdf/contrat-signe/abc")
    assert.match(d.text, /https:\/\/e\.fr\/api\/pdf\/contrat-signe\/abc/)
  })
})

describe("méthode et état", () => {
  it("signature d'avant le code = nom retapé ; deux parties quand l'employeur a signé", () => {
    assert.equal(methodOf(null), "NAME_ONLY")
    assert.equal(methodOf("NAME_ONLY"), "NAME_ONLY")
    assert.equal(methodOf("EMAIL_OTP"), "EMAIL_OTP")
    assert.equal(partiesState({ employerSignedAt: null }), "EMPLOYEE_ONLY")
    assert.equal(partiesState({ employerSignedAt: T0 }), "BOTH")
  })
})

describe("contreseing de l'employeur : administrateur seulement", () => {
  const base = { status: "SIGNED", kind: "CONTRACT", employerSignedAt: null, termsCurrent: true, signerUserId: "uL", actorUserId: "uA", actorRole: "ADMIN", confirm: true }
  it("administrateur (ou super-administrateur) : accepté", () => {
    assert.deepEqual(planCountersign(base), { ok: true })
    assert.deepEqual(planCountersign({ ...base, actorRole: "SUPER_ADMIN", kind: "AMENDMENT" }), { ok: true })
  })
  it("refusé : pas administrateur, sans fiche, pas signé, attestation, déjà fait, contrat modifié, son propre contrat, case non cochée", () => {
    assert.deepEqual(planCountersign({ ...base, actorRole: "EMPLOYEE" }), { ok: false, error: COUNTERSIGN_ERRORS.role })
    assert.deepEqual(planCountersign({ ...base, actorRole: "MANAGER" }), { ok: false, error: COUNTERSIGN_ERRORS.role })
    assert.deepEqual(planCountersign({ ...base, actorRole: null }), { ok: false, error: COUNTERSIGN_ERRORS.role })
    assert.deepEqual(planCountersign({ ...base, status: "PENDING" }), { ok: false, error: COUNTERSIGN_ERRORS.notSigned })
    assert.deepEqual(planCountersign({ ...base, kind: "ATTESTATION" }), { ok: false, error: COUNTERSIGN_ERRORS.kind })
    assert.deepEqual(planCountersign({ ...base, employerSignedAt: T0 }), { ok: false, error: COUNTERSIGN_ERRORS.already })
    assert.deepEqual(planCountersign({ ...base, termsCurrent: false }), { ok: false, error: COUNTERSIGN_ERRORS.outdated })
    assert.deepEqual(planCountersign({ ...base, signerUserId: "uA" }), { ok: false, error: COUNTERSIGN_ERRORS.self })
    assert.deepEqual(planCountersign({ ...base, confirm: false }), { ok: false, error: COUNTERSIGN_ERRORS.confirm })
  })
})

describe("remise du CDD : 2 jours ouvrables après l'embauche", () => {
  it("jours ouvrables : sauf dimanche et jours fériés", () => {
    assert.equal(isWorkingDay(day("2026-12-12")), true) // samedi
    assert.equal(isWorkingDay(day("2026-12-13")), false) // dimanche
    assert.equal(isWorkingDay(day("2026-12-25")), false) // Noël
  })
  it("date limite", () => {
    assert.equal(cddDeliveryDeadline(day("2026-12-14")).toISOString().slice(0, 10), "2026-12-16") // lundi → mercredi
    assert.equal(cddDeliveryDeadline(day("2026-12-11")).toISOString().slice(0, 10), "2026-12-14") // vendredi → samedi, lundi
    assert.equal(cddDeliveryDeadline(day("2026-12-24")).toISOString().slice(0, 10), "2026-12-28") // Noël et dimanche sautés
  })
  it("alerte : CDD seulement, non remis après la date limite, ou remis en retard", () => {
    const cdd = { type: "CDD", startDate: day("2026-12-14") }
    assert.equal(cddDeliveryCheck({ ...cdd, type: "CDI" }, null, "2027-01-30"), null)
    assert.equal(cddDeliveryCheck(cdd, null, "2026-12-16")?.late, false)
    const late = cddDeliveryCheck(cdd, null, "2026-12-17")
    assert.equal(late?.late, true)
    assert.match(cddDeliveryMessage(late!) ?? "", /pas encore remis.*16 décembre 2026/)
    assert.equal(cddDeliveryCheck(cdd, new Date("2026-12-16T22:30:00Z"), "2026-12-20")?.late, false) // 23 h 30 à Paris, le 16
    const after = cddDeliveryCheck(cdd, new Date("2026-12-16T23:30:00Z"), "2026-12-20") // 00 h 30 à Paris, le 17
    assert.equal(after?.late, true)
    assert.match(cddDeliveryMessage(after!) ?? "", /remis au salarié après le délai/)
    assert.equal(cddDeliveryMessage({ deadline: day("2026-12-16"), late: false, delivered: false }), null)
  })
})

describe("câblage", () => {
  const svc = read("src/lib/hr-hours/contract-signature.service.ts")
  const actions = read("src/lib/actions/hr-staff.actions.ts")
  it("drapeau éteint : la signature du lot 10, sans preuve ajoutée", () => {
    assert.match(svc, /if \(!deps\.enabled\) return signMine\(db, self, signatureId, \{ name: input\.name, accept: input\.accept \}, now\)\n/)
    assert.match(actions, /signWithCode\(prisma, self, id, \{ name, accept: form\.get\("accept"\) === "oui", code \}, serverNow\(\), contractSignatureDeps\(\)\)/)
    assert.doesNotMatch(actions, /svc\.signMine\(/)
  })
  it("essai compté avant la comparaison, au plus 5", () => {
    const counted = svc.indexOf("attempts: { increment: 1 }"), compared = svc.indexOf("codeMatches(code,")
    assert.ok(counted > 0 && compared > counted)
    assert.match(svc, /attempts: \{ lt: OTP_MAX_ATTEMPTS \}/)
  })
  it("le code n'est jamais journalisé, ni renvoyé à l'écran", () => {
    for (const f of [svc, actions, read("src/lib/hr-hours/contract-signature.runtime.ts")]) assert.doesNotMatch(f, /console\.(log|info|warn|error|debug)\([^)]*code/i)
    assert.match(svc, /Promise<StaffResult<\{ email: string \}>>/)
  })
  it("contreseing : rôle relu en base dans la société de la session", () => {
    assert.match(svc, /tx\.employee\.findFirst\(\{ where: \{ userId: ctx\.userId, companyId: ctx\.companyId, active: true \}/)
    assert.match(actions, /export async function countersignContractAction[\s\S]*?return run\(async \(ctx\)/)
  })
  it("migration additive et runbook", () => {
    const sql = read("prisma/migrations/20261230090000_contract_signature_otp/migration.sql")
    assert.doesNotMatch(sql, /DROP |ALTER COLUMN|^UPDATE |^DELETE /im)
    for (const line of sql.split("\n").filter((l) => l.includes("ADD COLUMN"))) assert.doesNotMatch(line, /NOT NULL/, line)
    const runbook = read("docs/runbooks/neon-20261230090000_contract_signature_otp.sql")
    assert.match(runbook, /current_database\(\) <> 'neondb'/)
    assert.match(runbook, /20261229090000_accommodation_cost_cancellation/)
  })
})
