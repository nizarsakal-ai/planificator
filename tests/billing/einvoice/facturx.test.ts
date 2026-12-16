/** Facture électronique, lot FX1 — XML Factur-X (EN 16931), lecture des identités figées, PDF avec XML joint. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { PDFDocument, PDFName, PDFDict, PDFArray, PDFRawStream } from "pdf-lib"
import { buildFacturXml, eInvoiceIssues, legalPaymentNotes, splitFrenchAddress, unitCode, type EInvoiceInput } from "@/lib/billing/einvoice/facturx.core"
import { attachFacturX } from "@/lib/billing/einvoice/facturx-pdf"
import { bankFromMentions, partyFromLines, termsFromMentions } from "@/lib/billing/einvoice/facturx.service"
import { sellerParty, buyerParty } from "@/lib/billing/pdf/document-data"

const base = (over: Partial<EInvoiceInput> = {}): EInvoiceInput => ({
  number: "F-2026-0042", kind: "INVOICE", issueDate: new Date("2026-12-10T00:00:00Z"), dueDate: new Date("2027-01-09T00:00:00Z"),
  seller: { name: "Atelier Exemple", address: "12 rue des Lilas, 75011 Paris", siret: "12345678900012", siren: "123456789", vatNumber: "FR40123456789", email: "contact@exemple.test" },
  buyer: { name: "Client Démo & Fils", address: "5 avenue du Port\n13002 Marseille", siret: "98765432100019", siren: "987654321", vatNumber: null, email: "client@exemple.test" },
  lines: [
    { designation: "Pose de cloison", description: "Placo BA13", unit: "m²", input: { quantityHundredths: BigInt(1250), unitPriceCents: BigInt(4500), discountBp: 1000, vatRateBp: 2000 } },
    { designation: "Déplacement", description: null, unit: "forfait", input: { quantityHundredths: BigInt(100), unitPriceCents: BigInt(6000), discountBp: 0, vatRateBp: 1000 } },
  ],
  globalDiscountBp: 500, vatReverseCharge: false, vatExempt: false,
  paymentTerms: "30 jours", iban: "FR7630006000011234567890189", bic: "AGRIFRPP", purchaseOrderRef: "BC-77", precedingInvoice: null,
  notes: ["Objet : travaux"], ...over,
})

const tag = (xml: string, name: string) => { const m = new RegExp(`<${name}[^>]*>([^<]*)</${name}>`).exec(xml); return m ? m[1] : null }
const all = (xml: string, name: string) => [...xml.matchAll(new RegExp(`<${name}[^>]*>([^<]*)</${name}>`, "g"))].map((m) => m[1])

function wellFormed(xml: string) {
  const dir = mkdtempSync(join(tmpdir(), "fx-")); const f = join(dir, "f.xml"); writeFileSync(f, xml)
  execFileSync("xmllint", ["--noout", f])
}

test("facture : profil EN 16931, type 380, totaux identiques au calcul du PDF", () => {
  const { xml, totals } = buildFacturXml(base())
  wellFormed(xml)
  assert.match(xml, /<ram:GuidelineSpecifiedDocumentContextParameter><ram:ID>urn:cen\.eu:en16931:2017<\/ram:ID>/)
  assert.equal(tag(xml, "ram:TypeCode"), "380")
  assert.match(xml, /<udt:DateTimeString format="102">20261210<\/udt:DateTimeString>/)
  const cents = (c: bigint) => (Number(c) / 100).toFixed(2)
  assert.equal(tag(xml, "ram:TaxBasisTotalAmount"), cents(totals.totalHTCents))
  assert.equal(all(xml, "ram:TaxTotalAmount")[0], cents(totals.totalVATCents))
  assert.equal(tag(xml, "ram:GrandTotalAmount"), cents(totals.totalTTCCents))
  assert.equal(tag(xml, "ram:DuePayableAmount"), cents(totals.totalTTCCents))
  assert.match(xml, /<ram:TaxTotalAmount currencyID="EUR">/)
})

test("cohérence EN 16931 : somme des lignes − remises = base, base par taux = total HT", () => {
  const { xml } = buildFacturXml(base())
  const n = (s: string | null) => Number(s)
  const summation = xml.slice(xml.indexOf("<ram:SpecifiedTradeSettlementHeaderMonetarySummation>"))
  const lineTotal = n(tag(summation, "ram:LineTotalAmount")), allowance = n(tag(xml, "ram:AllowanceTotalAmount")), basis = n(tag(xml, "ram:TaxBasisTotalAmount"))
  assert.equal((lineTotal - allowance).toFixed(2), basis.toFixed(2))
  const lineSums = all(xml, "ram:LineTotalAmount").slice(0, -1).map(Number).reduce((a, b) => a + b, 0)
  assert.equal(lineSums.toFixed(2), lineTotal.toFixed(2))
  const settlement = xml.slice(xml.indexOf("<ram:ApplicableHeaderTradeSettlement>"))
  const breakdownBases = all(settlement, "ram:BasisAmount").map(Number).reduce((a, b) => a + b, 0)
  assert.equal(breakdownBases.toFixed(2), basis.toFixed(2))
  const vat = all(settlement, "ram:CalculatedAmount").map(Number).reduce((a, b) => a + b, 0)
  assert.equal(vat.toFixed(2), Number(all(xml, "ram:TaxTotalAmount")[0]).toFixed(2))
})

test("identités : SIREN (0002), TVA (VA), adresse découpée, IBAN, échéance, bon de commande", () => {
  const { xml } = buildFacturXml(base())
  assert.match(xml, /<ram:ID schemeID="0002">123456789<\/ram:ID>/)
  assert.match(xml, /<ram:SellerTradeParty><ram:GlobalID schemeID="0009">12345678900012<\/ram:GlobalID><ram:Name>/)
  assert.match(xml, /<ram:ID schemeID="VA">FR40123456789<\/ram:ID>/)
  assert.match(xml, /<ram:PostcodeCode>13002<\/ram:PostcodeCode>/)
  assert.match(xml, /<ram:CityName>Marseille<\/ram:CityName>/)
  assert.match(xml, /<ram:IBANID>FR7630006000011234567890189<\/ram:IBANID>/)
  assert.match(xml, /<ram:TypeCode>58<\/ram:TypeCode>/)
  assert.match(xml, /20270109/)
  assert.match(xml, /<ram:IssuerAssignedID>BC-77<\/ram:IssuerAssignedID>/)
  assert.match(xml, /Client Démo &amp; Fils/)
})

test("avoir : 381, facture d'origine citée, pas de conditions de paiement", () => {
  const { xml } = buildFacturXml(base({ kind: "CREDIT_NOTE", dueDate: null, precedingInvoice: { number: "F-2026-0040", issueDate: new Date("2026-11-02T00:00:00Z") } }))
  wellFormed(xml)
  assert.equal(tag(xml, "ram:TypeCode"), "381")
  assert.match(xml, /<ram:InvoiceReferencedDocument>\s*<ram:IssuerAssignedID>F-2026-0040<\/ram:IssuerAssignedID>/)
  assert.doesNotMatch(xml, /SpecifiedTradePaymentTerms/)
})

test("acompte 386 ; déduction d'acompte = quantité négative, prix positif", () => {
  const lines = [...base().lines, { designation: "Acompte déduit", description: null, unit: "forfait", input: { quantityHundredths: BigInt(100), unitPriceCents: BigInt(-10000), discountBp: 0, vatRateBp: 2000, excludeGlobalDiscount: true } }]
  const dep = buildFacturXml(base({ kind: "DEPOSIT" })).xml
  assert.equal(tag(dep, "ram:TypeCode"), "386")
  const { xml } = buildFacturXml(base({ lines }))
  wellFormed(xml)
  assert.match(xml, /<ram:BilledQuantity unitCode="C62">-1.00<\/ram:BilledQuantity>/)
  assert.ok(all(xml, "ram:ChargeAmount").every((v) => !v.startsWith("-")))
})

test("autoliquidation AE et franchise en base E (293 B)", () => {
  const ae = buildFacturXml(base({ vatReverseCharge: true, buyer: { ...base().buyer, vatNumber: "DE123456789" } })).xml
  assert.match(ae, /<ram:CategoryCode>AE<\/ram:CategoryCode>/)
  assert.match(ae, /VATEX-EU-AE/)
  const lines = base().lines.map((l) => ({ ...l, input: { ...l.input, vatRateBp: 0 } }))
  const e = buildFacturXml(base({ vatExempt: true, lines, seller: { ...base().seller, vatNumber: null } })).xml
  wellFormed(e)
  assert.match(e, /<ram:CategoryCode>E<\/ram:CategoryCode>/)
  assert.match(e, /VATEX-FR-FRANCHISE/)
  assert.match(e, /<ram:ID schemeID="FC">123456789<\/ram:ID>/)
})

test("contrôles avant production : manques listés en clair", () => {
  assert.deepEqual(eInvoiceIssues(base()), [])
  const issues = eInvoiceIssues(base({ seller: { ...base().seller, siret: null, siren: null, vatNumber: null }, lines: [] }))
  const fields = issues.map((i) => i.field)
  assert.ok(fields.includes("seller.siren"))
  assert.ok(fields.includes("seller.vatNumber"))
  assert.ok(fields.includes("lines"))
  assert.ok(eInvoiceIssues(base({ vatReverseCharge: true })).some((i) => i.field === "buyer.vatNumber"))
  assert.ok(eInvoiceIssues(base({ kind: "CREDIT_NOTE", precedingInvoice: null })).some((i) => i.field === "precedingInvoice"))
})

test("adresse et unités", () => {
  assert.deepEqual(splitFrenchAddress("12 rue des Lilas, 75011 Paris"), { line: "12 rue des Lilas", postcode: "75011", city: "Paris" })
  assert.deepEqual(splitFrenchAddress("Lieu-dit sans code"), { line: "Lieu-dit sans code", postcode: null, city: null })
  assert.equal(unitCode("h"), "HUR")
  assert.equal(unitCode("m²"), "MTK")
  assert.equal(unitCode("truc"), "C62")
})

test("identités figées relues depuis le PDF (vendeur et client)", () => {
  const sp = sellerParty({ name: "Atelier", address: "12 rue des Lilas, 75011 Paris", siret: "12345678900012", email: "a@b.fr", phone: "01 02 03 04 05" },
    { vatNumber: "FR40123456789", legalForm: "SAS", shareCapital: "1 000 €", rcs: "RCS Paris 123 456 789", iban: null, bic: null, paymentTermsDays: 30 } as never)
  const s = partyFromLines(sp)
  assert.equal(s.address, "12 rue des Lilas, 75011 Paris")
  assert.equal(s.siret, "12345678900012"); assert.equal(s.siren, "123456789"); assert.equal(s.vatNumber, "FR40123456789"); assert.equal(s.email, "a@b.fr")
  const b = partyFromLines(buyerParty({ name: "Client", address: null, siret: "987654321", vatNumber: null, email: null }))
  assert.equal(b.address, null); assert.equal(b.siren, "987654321"); assert.equal(b.siret, null)
})

test("mentions figées : IBAN/BIC et conditions de paiement", () => {
  assert.deepEqual(bankFromMentions(["Règlement par virement : IBAN FR76 3000 6000 0112 3456 7890 189 — BIC AGRIFRPP"]), { iban: "FR7630006000011234567890189", bic: "AGRIFRPP" })
  assert.equal(bankFromMentions(["Rien"]), null)
  assert.equal(termsFromMentions(["Conditions de paiement : 45 jours fin de mois"]), "45 jours fin de mois")
  assert.equal(termsFromMentions(["Paiement à 30 jours."]), "Paiement à 30 jours")
})

test("PDF Factur-X : XML joint (relation Data), /AF et métadonnées XMP", async () => {
  const src = await PDFDocument.create(); src.addPage([595, 842]); const pdf = await src.save()
  const { xml } = buildFacturXml(base())
  const out = await attachFacturX(pdf, xml, { title: "Facture F-2026-0042", issueDate: new Date("2026-12-10T00:00:00Z"), now: new Date("2026-12-16T10:00:00Z") })
  const raw = Buffer.from(out).toString("latin1")
  assert.match(raw, /factur-x\.xml/)
  assert.match(raw, /\/AFRelationship \/Data/)
  assert.match(raw, /\/Subtype \/text#2Fxml/)
  const doc = await PDFDocument.load(out)
  assert.ok(doc.catalog.lookup(PDFName.of("AF"), PDFArray))
  const names = doc.catalog.lookup(PDFName.of("Names"), PDFDict)
  assert.ok(names.lookup(PDFName.of("EmbeddedFiles"), PDFDict))
  const meta = doc.catalog.lookup(PDFName.of("Metadata")) as PDFRawStream
  const xmp = Buffer.from(meta.contents).toString("utf8")
  assert.match(xmp, /<fx:ConformanceLevel>EN 16931<\/fx:ConformanceLevel>/)
  assert.match(xmp, /<fx:DocumentFileName>factur-x.xml<\/fx:DocumentFileName>/)
  assert.match(xmp, /<pdfaid:part>3<\/pdfaid:part>/)
  assert.equal(doc.getTitle(), "Facture F-2026-0042")
})

test("câblage : route ?format=facturx|xml, brouillon refusé, boutons hors brouillon", () => {
  const route = readFileSync("src/app/api/pdf/facture/[id]/route.tsx", "utf8")
  assert.match(route, /format !== "facturx" && format !== "xml"/)
  assert.match(route, /requireBillingRoute\(\)/)
  assert.match(route, /buildFacturX\(prisma, access\.ctx\.companyId, id\)/)
  assert.match(route, /, 422\)/)
  const actions = readFileSync("src/components/factures/InvoiceActions.tsx", "utf8")
  assert.match(actions, /status !== "DRAFT"[\s\S]*\?format=facturx[\s\S]*\?format=xml/)
  const svc = readFileSync("src/lib/billing/einvoice/facturx.service.ts", "utf8")
  assert.match(svc, /where: \{ id: invoiceId, companyId \}/)
  assert.match(svc, /assertStoredTotalsMatch/)
})

test("règles françaises (lot PA1) : cadre S1, adresses 0225 par SIREN, mentions PMD/PMT/AAB", () => {
  const { xml } = buildFacturXml(base())
  wellFormed(xml)
  assert.match(xml, /<ram:BusinessProcessSpecifiedDocumentContextParameter><ram:ID>S1<\/ram:ID>/)
  assert.match(xml, /<ram:SellerTradeParty>.*<ram:URIID schemeID="0225">123456789<\/ram:URIID>.*<\/ram:SellerTradeParty>/)
  assert.match(xml, /<ram:BuyerTradeParty>.*<ram:URIID schemeID="0225">987654321<\/ram:URIID>.*<\/ram:BuyerTradeParty>/)
  for (const code of ["PMD", "PMT", "AAB"]) assert.match(xml, new RegExp(`<ram:SubjectCode>${code}</ram:SubjectCode>`))
  // Client sans SIREN (particulier) : l'e-mail reste l'adresse électronique.
  const p = buildFacturXml(base({ buyer: { name: "Mme P", address: "1 rue A, 69001 Lyon", siret: null, siren: null, vatNumber: null, email: "p@exemple.test" } })).xml
  assert.match(p, /<ram:BuyerTradeParty>.*<ram:URIID schemeID="EM">p@exemple\.test<\/ram:URIID>/)
})

test("mentions de paiement : phrase de la société reprise, défaut légal sinon", () => {
  const custom = legalPaymentNotes(["Objet : X", "Pénalités au taux de 10 %. Indemnité de recouvrement : 40 €. Escompte de 2 % à 8 jours."])
  assert.deepEqual(custom.map((n) => n.code), ["PMD", "PMT", "AAB"])
  assert.equal(custom[0].content, "Pénalités au taux de 10 %.")
  assert.equal(custom[2].content, "Escompte de 2 % à 8 jours.")
  const fallback = legalPaymentNotes([])
  assert.match(fallback[1].content, /40 €/)
  assert.match(fallback[2].content, /Pas d'escompte/)
})
