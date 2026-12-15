import { logementSuggestionSchema } from "@/lib/validations/logement"
import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { capLogementAiText, describeAiErrorForLog, LOGEMENT_AI_TEXT_MAX_CHARS, LOGEMENT_AI_TEXT_TRUNCATED_NOTICE } from "@/lib/housing/logement-text-cap"

describe("texte libre du logement envoyé à l'IA", () => {
  it("texte court : inchangé", () => {
    assert.deepEqual(capLogementAiText("Hôtel du Lac, 12 rue X"), { text: "Hôtel du Lac, 12 rue X", truncated: false })
    const exact = "a".repeat(LOGEMENT_AI_TEXT_MAX_CHARS)
    assert.deepEqual(capLogementAiText(exact), { text: exact, truncated: false })
  })
  it("texte long : coupé à 8 000 caractères et signalé", () => {
    assert.equal(LOGEMENT_AI_TEXT_MAX_CHARS, 8000)
    const r = capLogementAiText("b".repeat(20_000))
    assert.equal(r.text.length, 8000)
    assert.equal(r.truncated, true)
    assert.match(LOGEMENT_AI_TEXT_TRUNCATED_NOTICE, /8000 premiers caractères/)
  })
  it("journal d'erreur : nom et code seulement, jamais le contenu", () => {
    const err = Object.assign(new Error("texte secret 12 rue X code 1234"), { name: "BadRequestError", status: 400 })
    const logged = describeAiErrorForLog(err)
    assert.deepEqual(logged, { name: "BadRequestError", code: 400 })
    assert.doesNotMatch(JSON.stringify(logged), /secret|1234/)
    assert.deepEqual(describeAiErrorForLog(new SyntaxError("Unexpected token")), { name: "SyntaxError" })
  })
  it("l'action envoie le texte plafonné et ne journalise pas l'erreur complète", () => {
    const src = readFileSync("src/lib/actions/logement.actions.ts", "utf8")
    assert.match(src, /capLogementAiText\(rawText\)/)
    assert.match(src, /depuis ce texte :\\n\\n\$\{aiText\}/)
    assert.doesNotMatch(src, /\$\{rawText\}/)
    assert.doesNotMatch(src, /console\.error\("\[parseLogementText\]", err\)/)
  })
})

it("suggestion logement : refuse les champs non textuels, inconnus, excessifs ou les dates impossibles", () => {
  assert.ok(logementSuggestionSchema.safeParse({ startDate: "2026-03-15", address: "Rue B", city: null, zipCode: "01234" }).success)
  for (const data of [{ zipCode: 12345 }, { city: ["Paris"] }, { address: {} }, { teamName: false }, { housingPlaceId: "p1" },
    { startDate: "2026-02-29" }, { notes: "a".repeat(8001) }, [], null]) {
    assert.equal(logementSuggestionSchema.safeParse(data).success, false)
  }
})
