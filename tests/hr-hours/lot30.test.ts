/**
 * Heures RH, lot 30 — e-mail au salarié pour un document à signer (envoi et relance) : interrupteur éteint par défaut,
 * contenu sans le document, lien https vers « Mon contrat », envoi après la transaction et jamais bloquant.
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import { mailCompanyName, myContractUrl, signatureMailContent, signatureMailEnabled, signatureMailKey, withMailNote } from "@/lib/hr-hours/signature-mail.core"

const read = (p: string) => readFileSync(p, "utf8")

describe("règles de l'e-mail", () => {
  it("éteint sauf HR_SIGNATURE_MAIL_ENABLED=true", () => {
    assert.equal(signatureMailEnabled({}), false)
    assert.equal(signatureMailEnabled({ HR_SIGNATURE_MAIL_ENABLED: "1" }), false)
    assert.equal(signatureMailEnabled({ HR_SIGNATURE_MAIL_ENABLED: "true" }), true)
  })
  it("lien https vers « Mon contrat » seulement", () => {
    assert.equal(myContractUrl("https://www.planificatorpro.fr/tableau"), "https://www.planificatorpro.fr/mon-contrat")
    for (const bad of [undefined, "", "http://www.planificatorpro.fr", "https://a:b@x.fr", "pas une adresse"]) assert.equal(myContractUrl(bad), null, String(bad))
  })
  it("contenu : société et lien, jamais le document ; objet sans retour à la ligne", () => {
    const m = signatureMailContent("REQUEST", "Atelier\r\nBcc: x@y.z", "https://e.fr/mon-contrat")
    assert.doesNotMatch(m.subject, /[\r\n]/)
    assert.match(m.text, /https:\/\/e\.fr\/mon-contrat/)
    assert.match(m.text, /ne contient pas le document/)
    assert.match(signatureMailContent("REMINDER", "Atelier", "https://e.fr/mon-contrat").subject, /^Rappel :/)
    assert.equal(mailCompanyName("   "), "Votre entreprise")
    assert.equal(mailCompanyName("x".repeat(200)).length, 80)
  })
  it("clé d'idempotence : une par demande, une par relance", () => {
    const at = new Date("2026-12-10T09:00:00Z")
    assert.equal(signatureMailKey("REQUEST", "s1", at), "hr-signature-request-s1")
    assert.equal(signatureMailKey("REMINDER", "s1", at), `hr-signature-reminder-s1-${at.getTime()}`)
  })
  it("message au responsable selon l'issue", () => {
    assert.equal(withMailNote("Fait.", "DISABLED"), "Fait.")
    assert.equal(withMailNote("Fait.", "SKIPPED"), "Fait.")
    assert.match(withMailNote("Fait.", "SENT"), /e-mail l'a aussi prévenu/)
    assert.match(withMailNote("Fait.", "FAILED"), /n'a pas pu partir/)
  })
})

describe("câblage", () => {
  it("actions : e-mail après la demande ou la relance réussie, erreurs absorbées", () => {
    const a = read("src/lib/actions/hr-staff.actions.ts")
    assert.match(a, /if \(!r\.ok\) return r\n\s*return \{ ok: true, okMessage: withMailNote\("Demande envoyée[^"]*", await mailAfter\(ctx, r\.value\.id, "REQUEST"\)\) \}/)
    assert.match(a, /await mailAfter\(ctx, id, "REMINDER"\)/)
    const after = a.slice(a.indexOf("async function mailAfter"), a.indexOf("export async function requestSignatureAction"))
    assert.match(after, /try \{\n\s*return await sendSignatureMail/)
    assert.match(after, /catch \{\n\s*console\.error\("\[heures-rh\] e-mail de signature en échec"\)\n\s*return "FAILED"/)
  })
  it("service : demande en attente, salarié actif de la société, jamais le responsable ; trace sans donnée personnelle", () => {
    const s = read("src/lib/hr-hours/signature-mail.service.ts")
    assert.match(s, /where: \{ id: signatureId, companyId: ctx\.companyId, status: "PENDING", employee: \{ active: true, companyId: ctx\.companyId \} \}/)
    assert.match(s, /s\.employee\.userId === ctx\.userId\) return "SKIPPED"/)
    assert.doesNotMatch(s, /console\./)
    // Le service de la demande n'envoie rien dans sa transaction.
    assert.doesNotMatch(read("src/lib/hr-hours/staff.service.ts"), /signature-mail|Resend/)
  })
  it("transport : compte Resend existant, expéditeur vérifié, réponse confirmée exigée", () => {
    const r = read("src/lib/hr-hours/signature-mail.runtime.ts")
    assert.match(r, /from: resolveSender\(\)/)
    assert.match(r, /\{ idempotencyKey \}/)
    assert.match(r, /if \(result\.error \|\| !result\.data\?\.id\) throw/)
  })
  it("page : mention de l'e-mail seulement s'il est actif", () => {
    assert.match(read("src/app/(dashboard)/planning-horaire/signatures/page.tsx"), /\{signatureMailEnabled\(\) \? " et un e-mail" : ""\}/)
  })
})
