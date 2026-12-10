/**
 * Heures RH, lot 31 — e-mail au responsable quand le salarié signe ou refuse un document : même interrupteur que le
 * lot 30, contenu sans nom ni document, lien https vers la page « Signatures », envoi après la réponse, jamais bloquant.
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import { answerMailContent, answerMailKey, appLink } from "@/lib/hr-hours/signature-mail.core"

const read = (p: string) => readFileSync(p, "utf8")

describe("règles de l'e-mail au responsable", () => {
  it("lien https vers la page « Signatures »", () => {
    assert.equal(appLink("https://www.planificatorpro.fr/x", "/planning-horaire/signatures"), "https://www.planificatorpro.fr/planning-horaire/signatures")
    assert.equal(appLink("http://www.planificatorpro.fr", "/planning-horaire/signatures"), null)
  })
  it("contenu : société, issue et lien ; ni nom ni document ; objet sur une ligne", () => {
    const s = answerMailContent("SIGNED", "Atelier\nDémo", "https://e.fr/planning-horaire/signatures")
    assert.doesNotMatch(s.subject, /[\r\n]/)
    assert.match(s.subject, /^Document signé/)
    assert.match(s.text, /a signé le document/)
    assert.match(s.text, /ne contient pas le document/)
    const d = answerMailContent("DECLINED", "Atelier", "https://e.fr/planning-horaire/signatures")
    assert.match(d.subject, /^Signature refusée/)
    assert.match(d.text, /a refusé de signer/)
  })
  it("une seule clé par demande (une seule réponse possible)", () => {
    assert.equal(answerMailKey("s1"), "hr-signature-answer-s1")
  })
})

describe("câblage", () => {
  const a = read("src/lib/actions/hr-staff.actions.ts")
  it("actions du salarié : e-mail après la réponse réussie, erreurs absorbées, message inchangé", () => {
    assert.match(a, /const r = await svc\.signMine\(prisma, self, id, [^\n]*\n\s*if \(!r\.ok\) return r\n\s*await answerMailAfter\(self, id, "SIGNED"\)/)
    assert.match(a, /const r = await svc\.declineMine\(prisma, self, id, reason, serverNow\(\)\)\n\s*if \(!r\.ok\) return r\n\s*await answerMailAfter\(self, id, "DECLINED"\)/)
    const fn = a.slice(a.indexOf("async function answerMailAfter"), a.indexOf("export async function signMyContractAction"))
    assert.match(fn, /try \{\n\s*await sendAnswerMail/)
    assert.match(fn, /catch \{\n\s*console\.error\("\[heures-rh\] e-mail de réponse à une signature en échec"\)/)
  })
  it("service : réponse du salarié de la session ; responsable administrateur actif, distinct du salarié", () => {
    const s = read("src/lib/hr-hours/signature-mail.service.ts")
    assert.match(s, /where: \{ id: signatureId, companyId: self\.companyId, employeeId: self\.employeeId, status: kind \}/)
    assert.match(s, /if \(!s \|\| s\.requestedById === self\.userId\) return "SKIPPED"/)
    assert.match(s, /where: \{ userId: s\.requestedById, companyId: self\.companyId, active: true, role: \{ in: \["ADMIN", "SUPER_ADMIN"\] \} \}/)
  })
})
