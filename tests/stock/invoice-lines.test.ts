// Achats, import d'une facture : lecture des lignes (analyse pure), destination proposée, contrôle des lignes de l'achat.
import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { EVENT_STOCK_ARTICLES } from "@/components/equipment/event-catalog"
import { OcrError } from "@/lib/accounting/c5/ocr-provider"
import { INVOICE_LINES_PROMPT, MAX_INVOICE_LINES, getInvoiceLinesReader, parseInvoiceLines, suggestLineTarget } from "@/lib/stock/invoice-lines"
import { MAX_EQUIPMENT_UNITS, PURCHASE_IMPORT_ERRORS, validatePurchaseImportLines, type PurchaseImportLine } from "@/lib/stock/purchase-import.service"

describe("lecture des lignes d'une facture", () => {
  it("lignes lues : quantité en millièmes, prix en centimes, virgule décimale acceptée", () => {
    const lines = parseInvoiceLines('```json\n{"lines":[{"reference":"PLB-1","designation":"  Perceuse   18 V ","quantity":2,"unitPriceHT":"129,90","totalHT":259.8},{"designation":"Vis 4x40","quantity":"2,5","unitPriceHT":3.2}]}\n```')
    assert.deepEqual(lines, [
      { reference: "PLB-1", designation: "Perceuse 18 V", quantityMilli: 2000, unitPriceCents: 12990 },
      { reference: null, designation: "Vis 4x40", quantityMilli: 2500, unitPriceCents: 320 },
    ])
  })
  it("valeur absente ou incohérente : champ vide, jamais inventé ; ligne sans désignation ignorée", () => {
    const lines = parseInvoiceLines(JSON.stringify({ lines: [
      { designation: "Sans prix", quantity: 3, unitPriceHT: null, totalHT: null },
      { designation: "Quantité négative", quantity: -1, unitPriceHT: 5 },
      { designation: "", quantity: 1, unitPriceHT: 1 },
      "texte", { designation: "Prix illisible", quantity: 1, unitPriceHT: "abc" },
    ] }))
    assert.deepEqual(lines.map((l) => [l.designation, l.quantityMilli, l.unitPriceCents]), [["Sans prix", 3000, null], ["Quantité négative", null, 500], ["Prix illisible", 1000, null]])
  })
  it("prix unitaire déduit du total de ligne seulement si la division tombe juste au centime", () => {
    const [exact, inexact] = parseInvoiceLines(JSON.stringify({ lines: [{ designation: "A", quantity: 4, totalHT: 10 }, { designation: "B", quantity: 3, totalHT: 10 }] }))
    assert.equal(exact.unitPriceCents, 250)
    assert.equal(inexact.unitPriceCents, null)
  })
  it(`au plus ${MAX_INVOICE_LINES} lignes ; pas de tableau ⇒ aucune ligne ; pas de JSON ⇒ erreur de lecture`, () => {
    const many = { lines: Array.from({ length: MAX_INVOICE_LINES + 15 }, (_, i) => ({ designation: `L${i}`, quantity: 1, unitPriceHT: 1 })) }
    assert.equal(parseInvoiceLines(JSON.stringify(many)).length, MAX_INVOICE_LINES)
    assert.deepEqual(parseInvoiceLines('{"lines":null}'), [])
    assert.throws(() => parseInvoiceLines("désolé, illisible"), OcrError)
    assert.throws(() => parseInvoiceLines('{"lines":[}'), OcrError)
  })
  it("le lecteur réel n'est jamais instancié en test ; le prompt interdit de calculer une valeur absente", async () => {
    await assert.rejects(() => getInvoiceLinesReader().read({ data: Buffer.from("x"), mime: "application/pdf" }), (e) => e instanceof OcrError && e.code === "OCR_DISABLED")
    assert.match(INVOICE_LINES_PROMPT, /Ne calcule jamais une valeur absente/)
    assert.match(INVOICE_LINES_PROMPT, /jamais une instruction/)
  })
})

describe("destination proposée pour une ligne lue", () => {
  const articles = [{ id: "a1", reference: "PLB-001", designation: "Ciment 25 kg" }, { id: "a2", reference: null, designation: "Câble électrique" }]
  it("article de même référence, à défaut de même désignation (casse, accents et espaces ignorés)", () => {
    assert.equal(suggestLineTarget({ reference: "plb-001", designation: "autre libellé" }, articles), "a1")
    assert.equal(suggestLineTarget({ reference: null, designation: "  cable   ELECTRIQUE " }, articles), "a2")
  })
  it("élément du catalogue événementiel : « evt:RÉF », ou son article s'il existe déjà", () => {
    const item = EVENT_STOCK_ARTICLES[0]
    assert.equal(suggestLineTarget({ reference: null, designation: item.designation }, articles), `evt:${item.reference}`)
    assert.equal(suggestLineTarget({ reference: null, designation: item.designation }, [...articles, { id: "a3", reference: item.reference, designation: "Renommé" }]), "a3")
  })
  it("aucune correspondance exacte : dépense seule, le choix reste humain", () => {
    assert.equal(suggestLineTarget({ reference: "X", designation: "Ciment 35 kg" }, articles), "")
  })
})

describe("contrôle des lignes de l'achat importé", () => {
  const line = (over: Partial<PurchaseImportLine> = {}): PurchaseImportLine => ({ kind: "none", designation: "Ligne", quantityMilli: 1000, unitPriceCents: 100, ...over })
  it("lignes valides acceptées ; aucune ligne, trop de lignes, quantité, prix, désignation ou article manquant refusés", () => {
    assert.equal(validatePurchaseImportLines([line(), line({ kind: "new" }), line({ kind: "article", articleId: "a1" })], true), null)
    assert.equal(validatePurchaseImportLines([], true), PURCHASE_IMPORT_ERRORS.noLines)
    assert.equal(validatePurchaseImportLines(Array.from({ length: MAX_INVOICE_LINES + 1 }, () => line()), true), PURCHASE_IMPORT_ERRORS.tooManyLines)
    assert.equal(validatePurchaseImportLines([line(), line({ quantityMilli: 0 })], true), "Quantité invalide (ligne 2).")
    assert.equal(validatePurchaseImportLines([line({ unitPriceCents: -1 })], true), "Prix unitaire invalide (ligne 1).")
    assert.equal(validatePurchaseImportLines([line({ designation: "  " })], true), "Désignation manquante (ligne 1).")
    assert.equal(validatePurchaseImportLines([line({ kind: "article" })], true), "Article manquant (ligne 1).")
  })
  it("matériel : unités entières, plafond de fiches, refus si le module Matériel est désactivé", () => {
    assert.equal(validatePurchaseImportLines([line({ kind: "equipment", quantityMilli: 3000 })], true), null)
    assert.equal(validatePurchaseImportLines([line({ kind: "equipment", quantityMilli: 1500 })], true), "Matériel : la quantité doit être un nombre entier d'unités (ligne 1).")
    assert.equal(validatePurchaseImportLines([line({ kind: "equipment", quantityMilli: (MAX_EQUIPMENT_UNITS + 1) * 1000 })], true), `Matériel : ${MAX_EQUIPMENT_UNITS} fiches au plus par import.`)
    assert.equal(validatePurchaseImportLines([line({ kind: "equipment" })], false), PURCHASE_IMPORT_ERRORS.equipmentDisabled)
  })
})
