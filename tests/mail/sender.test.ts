import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { DEFAULT_SENDER, companySender, replyToAddress, resolveSender, senderDisplayName, senderLocalPart } from "../../src/lib/mail/sender"

describe("expéditeur des e-mails (domaines vérifiés sur Resend)", () => {
  it("sans FROM_EMAIL : expéditeur par défaut sur planificatorpro.fr", () => {
    assert.equal(resolveSender(undefined), DEFAULT_SENDER)
    assert.equal(resolveSender("  "), DEFAULT_SENDER)
    assert.match(DEFAULT_SENDER, /<noreply@planificatorpro\.fr>$/)
  })

  it("FROM_EMAIL sur un domaine vérifié : conservé (planificatorpro.fr ou galyaevents.fr)", () => {
    assert.equal(resolveSender("Planificator <contact@planificatorpro.fr>"), "Planificator <contact@planificatorpro.fr>")
    assert.equal(resolveSender("noreply@galyaevents.fr"), "noreply@galyaevents.fr")
    assert.equal(resolveSender("Planificator <NoReply@PlanificatorPro.FR>"), "Planificator <NoReply@PlanificatorPro.FR>")
  })

  it("FROM_EMAIL sur un domaine non vérifié ou mal formé : repli sur l'expéditeur par défaut", () => {
    assert.equal(resolveSender("Planificator <noreply@gmail.com>"), DEFAULT_SENDER)
    assert.equal(resolveSender("noreply@planificatorpro.fr.evil.com"), DEFAULT_SENDER)
    assert.equal(resolveSender("pas-une-adresse"), DEFAULT_SENDER)
  })
})

describe("expéditeur au nom de la société émettrice", () => {
  it("nom de la société en clair, adresse à son nom sur le domaine vérifié", () => {
    assert.equal(companySender("Noisac Structures", undefined), '"Noisac Structures" <noisac-structures@planificatorpro.fr>')
    assert.equal(companySender("Électricité Générale & Fils", "noreply@galyaevents.fr"), '"Électricité Générale & Fils" <electricite-generale-fils@galyaevents.fr>')
    // Domaine configuré non vérifié : repli sur le domaine par défaut, jamais le domaine de la société.
    assert.equal(companySender("Noisac Structures", "contact@noisac-structures.com"), '"Noisac Structures" <noisac-structures@planificatorpro.fr>')
  })
  it("nom inutilisable : expéditeur par défaut ; aucune injection d'en-tête", () => {
    assert.equal(companySender("  ", undefined), DEFAULT_SENDER)
    assert.equal(companySender("***", undefined), DEFAULT_SENDER)
    assert.equal(senderDisplayName('Evil" <x@evil.com>\r\nBcc: y@evil.com'), "Evil x evil.com Bcc y evil.com")
    assert.equal(senderLocalPart("  --A  B--  "), "a-b")
    assert.ok(senderLocalPart("x".repeat(80)).length <= 40)
  })
  it("adresse de réponse : seulement une adresse bien formée", () => {
    assert.equal(replyToAddress(" contact@noisac.fr "), "contact@noisac.fr")
    assert.equal(replyToAddress(null), undefined)
    assert.equal(replyToAddress("pas une adresse"), undefined)
    assert.equal(replyToAddress("a@b.fr, c@d.fr"), undefined)
  })
})
