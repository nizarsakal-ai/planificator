/** Minimisation des données envoyées à l'IA (AITD §5) : masquage avant envoi, et choix par fonction. */
process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test"

import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import {
  REDACTION_TOKENS,
  isValidIbanChecksum,
  isValidLuhn,
  redactCardNumbers,
  redactEmails,
  redactForAi,
  redactIbanBic,
  redactPhones,
} from "@/lib/ai/redact"
import { summarizeConsultation } from "@/lib/acquisition/assistant/consultation-summary"
import { buildAnthropicExtractionPrompt } from "@/lib/acquisition/extraction/anthropic-extraction.prompt"
import { redactLogementTextForAi } from "@/lib/housing/logement-text-cap"

const IBAN_FR = "FR76 3000 6000 0112 3456 7890 189"
const IBAN_FR_COMPACT = "FR7630006000011234567890189"
const IBAN_DE = "DE89 3704 0044 0532 0130 00"

describe("IBAN et BIC", () => {
  it("clé de contrôle", () => {
    assert.equal(isValidIbanChecksum(IBAN_FR_COMPACT), true)
    assert.equal(isValidIbanChecksum("DE89370400440532013000"), true)
    assert.equal(isValidIbanChecksum("FR7630006000011234567890188"), false)
  })
  it("masque les IBAN avec ou sans espaces, français et étrangers, sans toucher au texte qui suit", () => {
    assert.equal(redactIbanBic(`IBAN : ${IBAN_FR} MERCI`), `IBAN : ${REDACTION_TOKENS.iban} MERCI`)
    assert.equal(redactIbanBic(`virement sur ${IBAN_FR_COMPACT}.`), `virement sur ${REDACTION_TOKENS.iban}.`)
    assert.equal(redactIbanBic(IBAN_DE), REDACTION_TOKENS.iban)
    assert.equal(redactIbanBic("BE68 5390 0754 7034"), REDACTION_TOKENS.iban)
  })
  it("après la mention IBAN, masqué même avec une clé fausse (faute de frappe)", () => {
    assert.equal(redactIbanBic("iban FR76 3000 6000 0112 3456 7890 188"), `iban ${REDACTION_TOKENS.iban}`)
  })
  it("BIC seulement après BIC ou SWIFT ; les mots en capitales restent", () => {
    assert.equal(redactIbanBic("BIC : BNPAFRPPXXX"), `BIC : ${REDACTION_TOKENS.bic}`)
    assert.equal(redactIbanBic("code SWIFT SOGEFRPP"), `code SWIFT ${REDACTION_TOKENS.bic}`)
    assert.equal(redactIbanBic("CHANTIER BORDEAUX PLANNING BNPAFRPP"), "CHANTIER BORDEAUX PLANNING BNPAFRPP")
  })
  it("pas de faux positif : référence courte, numéro de TVA, mots", () => {
    for (const s of ["Réf AB12 CDEF", "TVA FR40303265045", "PHASE 2 LOT 3", "FR12 1234 5678 9012 3456 7890 123"]) {
      assert.equal(redactIbanBic(s), s, s)
    }
  })
})

describe("e-mails", () => {
  it("masque les adresses", () => {
    assert.equal(redactEmails("Écrire à jean.dupont+devis@exemple.co.uk ou a@b.fr"), `Écrire à ${REDACTION_TOKENS.email} ou ${REDACTION_TOKENS.email}`)
  })
  it("laisse un texte sans adresse", () => {
    assert.equal(redactEmails("Rendez-vous @ 14h, chantier"), "Rendez-vous @ 14h, chantier")
  })
})

describe("téléphones", () => {
  it("formats français", () => {
    for (const p of ["06 12 34 56 78", "05.12.34.56.78", "01-23-45-67-89", "0612345678", "+33 6 12 34 56 78", "+33612345678", "+33 (0)6 12 34 56 78", "0033 6 12 34 56 78"]) {
      assert.equal(redactPhones(`Tél : ${p}.`), `Tél : ${REDACTION_TOKENS.phone}.`, p)
    }
  })
  it("formats internationaux", () => {
    for (const p of ["+44 20 7946 0958", "+1 (415) 555-2671", "+49 30 123456", "+212 6 12 34 56 78"]) {
      assert.equal(redactPhones(`Contact ${p}`), `Contact ${REDACTION_TOKENS.phone}`, p)
    }
  })
  it("pas de faux positif : dates, montants, SIRET, références", () => {
    for (const s of ["le 13/12/2026", "2026-12-13", "01.02.2026", "1 234,56 €", "SIRET 732 829 320 00074", "73282932000074", "réservation 4567891234", "S36 2026", "CP 75011"]) {
      assert.equal(redactPhones(s), s, s)
    }
  })
})

describe("cartes bancaires", () => {
  it("clé de Luhn", () => {
    assert.equal(isValidLuhn("4111111111111111"), true)
    assert.equal(isValidLuhn("4111111111111112"), false)
  })
  it("masque les cartes valides (groupées, contiguës, Amex)", () => {
    for (const c of ["4111 1111 1111 1111", "4111-1111-1111-1111", "5555555555554444", "3782 822463 10005"]) {
      assert.equal(redactCardNumbers(`Carte ${c} merci`), `Carte ${REDACTION_TOKENS.card} merci`, c)
    }
  })
  it("SIRET (14 chiffres, conforme à Luhn) jamais masqué comme carte ; ni numéro invalide, ni montant", () => {
    assert.equal(isValidLuhn("73282932000074"), true)
    for (const s of ["SIRET 73282932000074", "SIRET 732 829 320 00074", "Commande 4111111111111112", "Total 1 234 567,89 €", "SIREN 732829320"]) {
      assert.equal(redactCardNumbers(s), s, s)
    }
  })
})

describe("redactForAi", () => {
  const text = `Bonjour, M. Martin (martin@client.fr, 06 12 34 56 78). IBAN ${IBAN_FR}. Carte 4111 1111 1111 1111. SIRET 73282932000074, 1 200,00 € le 15/01/2027.`
  it("masque tout par défaut et garde le reste du texte", () => {
    const out = redactForAi(text)
    assert.doesNotMatch(out, /martin@client\.fr|06 12 34 56 78|FR76|4111/)
    assert.match(out, /M\. Martin/)
    assert.match(out, /SIRET 73282932000074, 1 200,00 € le 15\/01\/2027/)
  })
  it("garde les catégories demandées", () => {
    const out = redactForAi(text, { keep: ["phone", "email"] })
    assert.match(out, /martin@client\.fr, 06 12 34 56 78/)
    assert.doesNotMatch(out, /FR76|4111 1111/)
  })
  it("texte vide inchangé", () => {
    assert.equal(redactForAi(""), "")
  })
})

describe("par fonction", () => {
  const mail = `Demande de devis. Contact : Paul, paul@client.fr, 06 12 34 56 78. RIB : IBAN ${IBAN_FR} BIC BNPAFRPPXXX. Carte 4111 1111 1111 1111.`

  it("résumé de consultation : aucune coordonnée envoyée (IBAN, BIC, e-mail, téléphone, carte)", async () => {
    const requests: unknown[] = []
    const client = { messagesCreate: async (req: unknown) => { requests.push(req); return { stop_reason: "end_turn", content: [{ type: "text", text: "Résumé." }] } } }
    await summarizeConsultation({ subject: "Devis — rappeler au 06 98 76 54 32", text: mail }, client as never)
    const sent = JSON.stringify(requests[0])
    assert.doesNotMatch(sent, /paul@client\.fr|06 12 34 56 78|06 98 76 54 32|FR76|BNPAFRPPXXX|4111/)
    assert.match(sent, /Demande de devis/)
  })

  it("extraction des demandes clients : e-mail et téléphone gardés (champs extraits), IBAN, BIC et carte masqués", () => {
    const prompt = buildAnthropicExtractionPrompt({ subject: `Consultation ${IBAN_FR_COMPACT}`, body: mail, attachmentMetadata: [], maxPromptBytes: 100_000 })
    assert.match(prompt.user, /paul@client\.fr/)
    assert.match(prompt.user, /06 12 34 56 78/)
    assert.doesNotMatch(prompt.user, /FR76|BNPAFRPPXXX|4111/)
    // Les preuves sont vérifiées contre le texte réellement envoyé (masqué).
    assert.doesNotMatch(prompt.bodySent + prompt.subjectSent, /FR76|4111/)
  })

  it("texte libre du logement : téléphone gardé (champ extrait), e-mail, IBAN et carte masqués", () => {
    const out = redactLogementTextForAi(mail)
    assert.match(out, /06 12 34 56 78/)
    assert.doesNotMatch(out, /paul@client\.fr|FR76|4111/)
    const src = readFileSync("src/lib/actions/logement.actions.ts", "utf8")
    assert.match(src, /const aiText = redactLogementTextForAi\(cappedText\)/)
  })
})
