import { readFileSync } from "node:fs"
/**
 * Facture pro forma d'un devis (13/12/2026) — preuves exécutables.
 *  - numéro : préfixe du devis remplacé par « PF » ;
 *  - transformation pure : titre, référence du devis, mention « sans valeur comptable », pas d'encadré de signature,
 *    lignes et totaux strictement identiques, objet d'entrée non modifié ;
 *  - rendu réel @react-pdf puis extraction du texte.
 */
import assert from "node:assert/strict"
import { describe, it } from "node:test"
import React from "react"
import { renderToBuffer } from "@react-pdf/renderer"
import { extractText, getDocumentProxy } from "unpdf"
import { Prisma } from "@prisma/client"
import { DocumentPdf } from "@/lib/billing/pdf/DocumentPdf"
import { QUOTE_ACCEPTANCE_MENTION, buyerParty, legalMentions, linesAndTotals, sellerParty, type DocumentPdfData } from "@/lib/billing/pdf/document-data"
import { PROFORMA_HT_MENTION, PROFORMA_MENTION, PROFORMA_TITLE, proformaNumber, toProformaPdfData } from "@/lib/billing/pdf/proforma"
import { DEFAULT_BILLING_SETTINGS } from "@/lib/billing/settings"

;(globalThis as { React?: typeof React }).React = React

const dec = (v: string) => new Prisma.Decimal(v)
const SELLER = { name: "SOCIETE EXEMPLE", address: "1 rue de l'Exemple 75001 Paris", siret: "12345678900012", email: "contact@exemple.test", phone: null }
const BUYER = { name: "CLIENT EXEMPLE", address: "2 avenue du Test 69001 Lyon", siret: "98765432100019", vatNumber: null, email: "client@exemple.test" }

function quoteData(over: Partial<DocumentPdfData> = {}): DocumentPdfData {
  const { pdfLines, totals } = linesAndTotals([
    { designation: "Montage de structure", description: "10 x 40 m", unit: "U", quantity: dec("5"), unitPrice: dec("2000"), vatRate: dec("20"), lineHT: dec("0"), discountBp: 0 },
    { designation: "Frais de déplacement", description: null, unit: "km", quantity: dec("1800"), unitPrice: dec("0.85"), vatRate: dec("20"), lineHT: dec("0"), discountBp: 0 },
  ], 0, false)
  return {
    title: "DEVIS", number: "DEV-2026-0042",
    meta: [{ label: "Date", value: "13/12/2026" }, { label: "Valable jusqu'au", value: "13/01/2027" }, { label: "Chantier", value: "Salon" }],
    seller: sellerParty(SELLER, DEFAULT_BILLING_SETTINGS), buyer: buyerParty(BUYER), subject: "Salon", lines: pdfLines, totals,
    mentions: legalMentions(DEFAULT_BILLING_SETTINGS, { vatReverseCharge: false, paymentTerms: null, kind: "quote", legacy: true }),
    notes: null, footer: null, signature: { name: "Jeanne Martin", date: "14/12/2026" }, signatureKind: "quote", legalFooter: null, logoDataUrl: null,
    ...over,
  }
}

describe("proformaNumber", () => {
  it("remplace le préfixe du devis par PF, quel que soit son format", () => {
    assert.equal(proformaNumber("DEV-2026-0042"), "PF-2026-0042")
    assert.equal(proformaNumber("D-2026-0042"), "PF-2026-0042")
    assert.equal(proformaNumber("DEVIS 2026-7"), "PF-2026-7")
    assert.equal(proformaNumber("2026-0042"), "PF-2026-0042")
    assert.equal(proformaNumber("  DEV-2026-0042 "), "PF-2026-0042")
  })
})

describe("toProformaPdfData", () => {
  it("change le titre, le numéro, les repères et les mentions ; lignes et totaux identiques ; entrée non modifiée", () => {
    const quote = quoteData()
    const frozen = JSON.stringify(quote)
    const pf = toProformaPdfData(quote)
    assert.equal(pf.title, PROFORMA_TITLE)
    assert.equal(pf.number, "PF-2026-0042")
    assert.deepEqual(pf.meta, [{ label: "Date", value: "13/12/2026" }, { label: "Chantier", value: "Salon" }, { label: "Devis", value: "DEV-2026-0042" }])
    assert.equal(pf.mentions[0], PROFORMA_MENTION)
    assert.ok(quote.mentions.includes(QUOTE_ACCEPTANCE_MENTION))
    assert.deepEqual(pf.mentions.slice(1), quote.mentions.filter((m) => m !== QUOTE_ACCEPTANCE_MENTION))
    assert.deepEqual(pf.lines, quote.lines)
    assert.deepEqual(pf.totals, quote.totals)
    assert.deepEqual(pf.seller, quote.seller)
    assert.deepEqual(pf.buyer, quote.buyer)
    assert.ok(!("signature" in pf) && !("signatureKind" in pf), "pas d'encadré de signature sur la pro forma")
    assert.equal(JSON.stringify(quote), frozen, "le devis d'origine n'est pas modifié")
  })

  it("rendu réel : titre, numéro PF, référence du devis, mention, mêmes montants, pas de « Bon pour accord »", async () => {
    const pf = toProformaPdfData(quoteData())
    const buf = await renderToBuffer(DocumentPdf({ data: pf }))
    const { text } = await extractText(await getDocumentProxy(new Uint8Array(buf)), { mergePages: true })
    const flat = text.replace(/[  ]/g, " ").replace(/\s+/g, " ")
    assert.ok(flat.includes("FACTURE PRO FORMA"), "titre")
    assert.ok(flat.includes("PF-2026-0042"), "numéro pro forma")
    assert.ok(flat.includes("DEV-2026-0042"), "référence du devis")
    assert.ok(flat.includes("document sans valeur comptable"), "mention pro forma")
    for (const amount of ["11 530,00 €", "2 306,00 €", "13 836,00 €"]) assert.ok(flat.includes(amount), `montant ${amount}`)
    assert.ok(!flat.includes("Bon pour accord") && !flat.includes("Jeanne Martin"), "aucun encadré de signature")
    assert.ok(!flat.includes("Valable jusqu'au"), "la date de validité du devis n'est pas un repère de la pro forma")
  })

  it("version HT : total HT seul, ni TVA ni TTC, mention hors taxes", async () => {
    const pf = toProformaPdfData(quoteData(), { htOnly: true })
    assert.equal(pf.totalsHtOnly, true)
    assert.equal(pf.mentions[1], PROFORMA_HT_MENTION)
    const buf = await renderToBuffer(DocumentPdf({ data: pf }))
    const { text } = await extractText(await getDocumentProxy(new Uint8Array(buf)), { mergePages: true })
    const flat = text.replace(/[\u00a0\u202f]/g, " ").replace(/\s+/g, " ")
    assert.ok(flat.includes("FACTURE PRO FORMA") && flat.includes("Total HT") && flat.includes("11 530,00 €"))
    assert.ok(!flat.includes("Total TTC") && !flat.includes("Total TVA") && !flat.includes("13 836,00 €") && !flat.includes("2 306,00 €"), "ni TVA ni TTC")
    assert.ok(flat.includes("hors taxes"))
    assert.ok(!/\bTVA\b/.test(flat.split("CONDITIONS ET MENTIONS")[0]) && !flat.includes("20 %"), "ni colonne TVA ni taux sur les lignes")
    const ttc = (await extractText(await getDocumentProxy(new Uint8Array(await renderToBuffer(DocumentPdf({ data: toProformaPdfData(quoteData()) })))), { mergePages: true })).text
    assert.ok(ttc.includes("TVA") && ttc.replace(/[\u00a0\u202f]/g, " ").includes("20 %"), "version TTC : colonne TVA conservée")
    assert.equal(toProformaPdfData(quoteData()).totalsHtOnly, undefined, "version TTC inchangée")
  })

  it("colonne Remise : absente sans remise (TTC et HT), présente dès qu'une ligne en porte une ; devis inchangé", async () => {
    const text = async (data: DocumentPdfData) => (await extractText(await getDocumentProxy(new Uint8Array(await renderToBuffer(DocumentPdf({ data })))), { mergePages: true })).text
    const quote = quoteData()
    assert.ok((await text(quote)).includes("Remise"), "sans le réglage, le modèle Classique garde sa colonne historique")
    assert.ok(!(await text({ ...quote, hideEmptyDiscountColumn: true })).includes("Remise"), "devis : colonne masquée sans remise")
    assert.match(readFileSync("src/lib/billing/pdf/quote-pdf.ts", "utf8"), /hideEmptyDiscountColumn: true/, "le PDF du devis active le réglage")
    assert.match(readFileSync("src/lib/billing/pdf/invoice-pdf.ts", "utf8"), /hideEmptyDiscountColumn: true/, "le PDF des factures active le réglage")
    assert.match(readFileSync("src/lib/billing/pdf/commercial-pdf.ts", "utf8"), /BON DE COMMANDE CLIENT[\s\S]{0,250}hideEmptyDiscountColumn: true/, "le bon de commande client active le réglage")
    const validity = "Validité de l'offre : jusqu'au 08/01/2027. Au-delà, les prix et disponibilités sont à reconfirmer."
    const pf = toProformaPdfData(quoteData({ mentions: [validity, "Conditions de paiement : paiement à 30 jours."] }))
    assert.ok(!pf.mentions.some((m) => m.includes("Validité de l'offre")), "la validité de l'offre reste sur le devis")
    assert.ok(pf.mentions.includes("Conditions de paiement : paiement à 30 jours."), "les autres mentions sont conservées")
    assert.ok(!(await text(toProformaPdfData(quote))).includes("Remise"), "pro forma TTC sans remise")
    assert.ok(!(await text(toProformaPdfData(quote, { htOnly: true }))).includes("Remise"), "pro forma HT sans remise")
    const { pdfLines, totals } = linesAndTotals([{ designation: "Montage", description: null, unit: "U", quantity: dec("1"), unitPrice: dec("1000"), vatRate: dec("20"), lineHT: dec("0"), discountBp: 1000 }], 0, false)
    const discounted = await text(toProformaPdfData(quoteData({ lines: pdfLines, totals })))
    assert.ok(discounted.includes("Remise") && discounted.includes("10"), "remise présente : colonne affichée")
  })

  it("version anglaise : titre traduit", async () => {
    const pf = toProformaPdfData(quoteData({ design: { template: "classic", primaryColor: "#0f3460", secondaryColor: "#64748b", layout: "A4", showClientIds: true, showBankDetails: false, showDeliveryAddress: false, language: "EN" } as never }))
    const buf = await renderToBuffer(DocumentPdf({ data: pf }))
    const { text } = await extractText(await getDocumentProxy(new Uint8Array(buf)), { mergePages: true })
    assert.ok(text.includes("PRO FORMA INVOICE"))
  })
})
