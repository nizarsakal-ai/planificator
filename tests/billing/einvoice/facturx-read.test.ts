/** Facture électronique, lot FX2 — réception : lecture d'une facture fournisseur Factur-X (XML CII joint au PDF). */
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { AFRelationship, PDFDocument } from "pdf-lib"
import { buildFacturXml, type EInvoiceInput } from "@/lib/billing/einvoice/facturx.core"
import { attachFacturX } from "@/lib/billing/einvoice/facturx-pdf"
import { embeddedInvoiceXml, parseCiiInvoice, readReceivedEInvoice } from "@/lib/billing/einvoice/facturx-read"

const input = (over: Partial<EInvoiceInput> = {}): EInvoiceInput => ({
  number: "FV-2026-118", kind: "INVOICE", issueDate: new Date("2026-12-02T00:00:00Z"), dueDate: new Date("2027-01-01T00:00:00Z"),
  seller: { name: "Négoce Matériaux & Cie", address: "3 quai Ouest, 69002 Lyon", siret: "55210055400013", siren: "552100554", vatNumber: "FR12552100554", email: null },
  buyer: { name: "Atelier Démo", address: "12 rue des Lilas, 75011 Paris", siret: null, siren: "123456789", vatNumber: "FR40123456789", email: null },
  lines: [{ designation: "Plaques BA13", description: null, unit: "u", input: { quantityHundredths: BigInt(4000), unitPriceCents: BigInt(899), discountBp: 0, vatRateBp: 2000 } }],
  globalDiscountBp: 0, vatReverseCharge: false, vatExempt: false, paymentTerms: null, iban: null, bic: null, purchaseOrderRef: null, precedingInvoice: null, notes: [], ...over,
})
async function blankPdf() { const d = await PDFDocument.create(); d.addPage(); return d.save() }

test("PDF Factur-X reçu : fournisseur, SIRET, numéro, date, montants et taux exacts, sans lecture automatique", async () => {
  const { xml, totals } = buildFacturXml(input())
  const pdf = await attachFacturX(await blankPdf(), xml, { title: "Facture", issueDate: new Date("2026-12-02T00:00:00Z") })
  const r = await readReceivedEInvoice({ data: pdf, mime: "application/pdf" })
  assert.ok(r)
  const e = r.extraction
  assert.equal(e.supplier, "Négoce Matériaux & Cie")
  assert.equal(e.siret, "55210055400013")
  assert.equal(e.invoiceNumber, "FV-2026-118")
  assert.equal(e.date, "2026-12-02")
  assert.equal(e.totalHTCents, totals.totalHTCents)
  assert.equal(e.vatCents, totals.totalVATCents)
  assert.equal(e.totalTTCCents, totals.totalTTCCents)
  assert.equal(e.vatRateBp, 2000)
  assert.equal(e.category, null)
  assert.equal(r.invoice.dueDate, "2027-01-01")
  assert.equal(r.invoice.sellerVat, "FR12552100554")
})

test("plusieurs taux de TVA : taux laissé vide ; avoir : montants positifs, type 381", async () => {
  const lines = [...input().lines, { designation: "Livraison", description: null, unit: "forfait", input: { quantityHundredths: BigInt(100), unitPriceCents: BigInt(5000), discountBp: 0, vatRateBp: 1000 } }]
  const multi = parseCiiInvoice(buildFacturXml(input({ lines })).xml)
  assert.equal(multi?.vatRateBp, null)
  const credit = buildFacturXml(input({ kind: "CREDIT_NOTE", precedingInvoice: { number: "FV-2026-100", issueDate: new Date("2026-11-01T00:00:00Z") } })).xml
  const pdf = await attachFacturX(await blankPdf(), credit, { title: "Avoir", issueDate: new Date() })
  const r = await readReceivedEInvoice({ data: pdf, mime: "application/pdf" })
  assert.equal(r?.invoice.typeCode, "381")
  assert.ok((r?.extraction.totalTTCCents ?? BigInt(-1)) > BigInt(0))
})

test("autres logiciels : préfixes d'espace de noms différents, fichier ZUGFeRD, SIREN seul", async () => {
  const xml = buildFacturXml(input({ seller: { ...input().seller, siret: null } })).xml.replace(/rsm:/g, "inv:").replace(/xmlns:rsm=/, "xmlns:inv=").replace(/ram:/g, "a:").replace(/xmlns:ram=/, "xmlns:a=")
  const d = await PDFDocument.load(await blankPdf())
  await d.attach(new TextEncoder().encode(xml), "zugferd-invoice.xml", { mimeType: "text/xml", afRelationship: AFRelationship.Alternative })
  const r = await readReceivedEInvoice({ data: await d.save(), mime: "application/pdf" })
  assert.ok(r)
  assert.equal(r.extraction.siret, null)
  assert.equal(r.invoice.sellerSiren, "552100554")
  assert.equal(r.extraction.invoiceNumber, "FV-2026-118")
})

test("rien d'exploitable ⇒ null (parcours habituel) : PDF simple, autre pièce jointe, devise étrangère, fichier abîmé", async () => {
  assert.equal(await readReceivedEInvoice({ data: await blankPdf(), mime: "application/pdf" }), null)
  const d = await PDFDocument.load(await blankPdf())
  await d.attach(new TextEncoder().encode("<a/>"), "notes.xml", { mimeType: "text/xml" })
  assert.equal(await embeddedInvoiceXml(await d.save()), null)
  const usd = buildFacturXml(input()).xml.replace(/<ram:InvoiceCurrencyCode>EUR</, "<ram:InvoiceCurrencyCode>USD<")
  assert.equal(await readReceivedEInvoice({ data: new TextEncoder().encode(usd), mime: "application/xml" }), null)
  assert.equal(await readReceivedEInvoice({ data: new TextEncoder().encode("%PDF-1.7 abîmé"), mime: "application/pdf" }), null)
  assert.equal(parseCiiInvoice("<Invoice><ID>1</ID></Invoice>"), null)
})

test("caractères échappés et CDATA relus correctement", () => {
  const xml = buildFacturXml(input({ seller: { ...input().seller, name: "Dupont <Frères> & Fils" } })).xml
  assert.equal(parseCiiInvoice(xml)?.sellerName, "Dupont <Frères> & Fils")
})

test("câblage : lecture avant la lecture automatique, sauf lignes d'un achat importé ; mention dans le formulaire", () => {
  const svc = readFileSync("src/lib/accounting/c5/supplier-invoice.service.ts", "utf8")
  const i = svc.indexOf("readReceivedEInvoice({"), j = svc.indexOf("checkAiAccess(db, { companyId: ctx.companyId")
  assert.ok(i > 0 && j > i, "la facture électronique est lue avant toute demande d'accord IA")
  assert.match(svc, /if \(!opts\?\.extraPrompt && f\.mime === "application\/pdf"\)/)
  assert.match(svc, /source: "EINVOICE"/)
  const form = readFileSync("src/components/comptabilite/SupplierInvoiceForm.tsx", "utf8")
  assert.match(form, /e\.source === "EINVOICE"/)
})
