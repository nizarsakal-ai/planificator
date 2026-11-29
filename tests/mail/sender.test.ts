import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { DEFAULT_SENDER, resolveSender } from "../../src/lib/mail/sender"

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
