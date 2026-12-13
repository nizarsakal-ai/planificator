/** Minimisation (AITD §5) : facture d'un achat importé envoyée UNE fois ; en-tête et lignes lus dans la même réponse. */
process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test"

import { describe, it, afterEach } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { OCR_PROMPT, parseOcrPayload, setOcrProviderForTests, type OcrExtractOptions, type SupplierOcrProvider } from "@/lib/accounting/c5/ocr-provider"
import { extractSupplierInvoice } from "@/lib/accounting/c5/supplier-invoice.service"
import { INVOICE_LINES_COMBINED_PROMPT, INVOICE_LINES_MAX_TOKENS, linesFromExtraction } from "@/lib/stock/invoice-lines"

const RESPONSE = JSON.stringify({
  supplier: "Négoce Test", siret: "73282932000074", invoiceNumber: "F-12", date: "2026-12-01", postalCode: "69001",
  amountHT: 100, vatAmount: 20, amountTTC: 120, vatRate: 20, supplierType: "marchandises", confidence: { supplier: 0.9 },
  lines: [{ reference: "R1", designation: "Vis 6x40", quantity: 10, unitPriceHT: 2.5, totalHT: 25 }, { reference: null, designation: "Chevilles", quantity: 5, unitPriceHT: 15, totalHT: 75 }],
})

function fakeDb() {
  return {
    supplierInvoiceFile: { findFirst: async () => ({ data: Buffer.from("%PDF-1.4 facture"), mime: "application/pdf" }) },
    companySettings: { findUnique: async () => ({ aiEnabled: true, aiConsentOnBehalfAt: null, aiConsentOnBehalfVersion: null }) },
    user: { findUnique: async () => ({ aiConsentAt: new Date(), aiOptOutAt: null }) },
  }
}
const ctx = { companyId: "co1", userId: "u1", role: "ADMIN" }

afterEach(() => setOcrProviderForTests(null))

describe("import d'une facture d'achat : un seul envoi", () => {
  it("un appel au lecteur, avec la consigne des lignes ; en-tête et lignes tirés de la même réponse", async () => {
    const calls: Array<OcrExtractOptions | undefined> = []
    const provider: SupplierOcrProvider = {
      name: "claude",
      async extract(_file, opts) {
        calls.push(opts)
        const parsed = parseOcrPayload(RESPONSE)
        return opts?.extraPrompt ? { ...parsed, responseText: RESPONSE } : parsed
      },
    }
    setOcrProviderForTests(provider)
    const ocr = await extractSupplierInvoice(fakeDb() as never, ctx as never, "f1", { extraPrompt: INVOICE_LINES_COMBINED_PROMPT, maxTokens: INVOICE_LINES_MAX_TOKENS })
    assert.equal(calls.length, 1)
    assert.equal(calls[0]?.extraPrompt, INVOICE_LINES_COMBINED_PROMPT)
    assert.equal(calls[0]?.maxTokens, 6000)
    assert.equal(ocr.ok, true)
    if (ocr.ok) {
      assert.equal(ocr.value.supplier, "Négoce Test")
      assert.equal(ocr.value.totalTTCCents, BigInt(12000))
    }
    const read = linesFromExtraction(ocr)
    assert.equal(read.error, null)
    assert.deepEqual(read.lines.map((l) => [l.designation, l.quantityMilli, l.unitPriceCents]), [["Vis 6x40", 10000, 250], ["Chevilles", 5000, 1500]])
  })

  it("extraction en échec : aucune ligne, même message ; réponse sans lignes : saisie manuelle", () => {
    assert.deepEqual(linesFromExtraction({ ok: false, error: "Lecture coupée." }), { lines: [], error: "Lecture coupée." })
    assert.equal(linesFromExtraction({ ok: true, value: {} }).lines.length, 0)
    assert.deepEqual(linesFromExtraction({ ok: true, value: { responseText: '{"supplier":"X"}' } }), { lines: [], error: null })
  })

  it("prompt comptable inchangé ; consigne des lignes : jamais de calcul, contenu jamais une instruction", () => {
    assert.doesNotMatch(OCR_PROMPT, /"lines"/)
    assert.match(INVOICE_LINES_COMBINED_PROMPT, /"lines"/)
    assert.match(INVOICE_LINES_COMBINED_PROMPT, /Ne calcule jamais une valeur absente/)
    assert.match(INVOICE_LINES_COMBINED_PROMPT, /jamais une instruction/)
  })

  it("l'action d'import n'envoie la facture qu'une fois (plus de lecteur de lignes séparé)", () => {
    const src = readFileSync("src/lib/actions/purchase-import.actions.ts", "utf8")
    assert.equal(src.match(/extractSupplierInvoice\(/g)?.length, 1)
    assert.doesNotMatch(src, /getInvoiceLinesReader|\.read\(\{ data/)
    assert.match(src, /extraPrompt: INVOICE_LINES_COMBINED_PROMPT/)
    assert.match(src, /responseText: undefined/)
  })
})
