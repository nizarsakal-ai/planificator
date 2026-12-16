/**
 * Facture électronique, lot FX1 — XML Factur-X (CII D16B, profil EN 16931) d'une facture, d'une facture d'acompte ou
 * d'un avoir. Logique pure : aucune base, aucune session. Les montants viennent du même calcul que le PDF
 * (`computeDocumentTotals`) ; l'identité des parties vient du contenu figé à l'émission (snapshot).
 *
 * Choix :
 *  - type de document : 380 facture, 386 facture d'acompte, 381 avoir (montants positifs, comme sur le PDF) ;
 *  - ligne de déduction d'acompte (prix négatif) : quantité négative et prix net positif (le prix net d'un article ne
 *    peut pas être négatif, règle BR-27) ;
 *  - remise de ligne : remise de ligne (BT-136) ; remise globale : une remise de document par taux de TVA (BT-92) ;
 *  - catégories de TVA : S (taux positif), AE (autoliquidation), E (franchise en base, art. 293 B du CGI), Z (taux nul) ;
 *  - identifiants : SIREN (schéma 0002) et numéro de TVA intracommunautaire ; pays FR par défaut.
 * Hors périmètre : transmission par une plateforme agréée (réforme 2026-2027) et mentions propres à la norme française
 * complémentaire ; le fichier se dépose sur la plateforme choisie par l'entreprise.
 */
import { computeDocumentTotals, type DocumentLineInput, type DocumentTotals } from "@/lib/billing/money"

export const FACTURX_FILENAME = "factur-x.xml"
export const FACTURX_GUIDELINE = "urn:cen.eu:en16931:2017"

export type EInvoiceKind = "INVOICE" | "DEPOSIT" | "CREDIT_NOTE"
export const TYPE_CODE: Record<EInvoiceKind, string> = { INVOICE: "380", DEPOSIT: "386", CREDIT_NOTE: "381" }

export interface EInvoiceParty {
  name: string
  /** Adresse en une ou plusieurs lignes (texte libre de la fiche). */
  address: string | null
  siret: string | null
  siren: string | null
  vatNumber: string | null
  email: string | null
}

export interface EInvoiceLine {
  designation: string
  description: string | null
  unit: string
  input: DocumentLineInput
}

export interface EInvoiceInput {
  number: string
  kind: EInvoiceKind
  issueDate: Date
  dueDate: Date | null
  seller: EInvoiceParty
  buyer: EInvoiceParty
  lines: EInvoiceLine[]
  globalDiscountBp: number
  vatReverseCharge: boolean
  /** Franchise en base de TVA (art. 293 B du CGI) : pas de numéro de TVA et aucune TVA facturée. */
  vatExempt: boolean
  paymentTerms: string | null
  iban: string | null
  bic: string | null
  /** Référence de commande du client (BT-13). */
  purchaseOrderRef: string | null
  /** Facture d'origine d'un avoir (BT-25, BT-26). */
  precedingInvoice: { number: string; issueDate: Date } | null
  notes: string[]
}

export interface EInvoiceIssue { field: string; message: string }

const digits = (v: string | null | undefined) => (v ?? "").replace(/\s/g, "")
const cleanVat = (v: string | null | undefined) => (v ?? "").replace(/\s/g, "").toUpperCase()

/** Code postal et ville en fin d'adresse française (« 12 rue X, 75011 Paris ») ; null si absents. */
export function splitFrenchAddress(address: string | null): { line: string | null; postcode: string | null; city: string | null } {
  const text = (address ?? "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean).join(", ")
  if (!text) return { line: null, postcode: null, city: null }
  const m = /^(.*?)[,\s]*\b(\d{5})\s+([^,\d][^,]*?)\s*(?:,\s*France)?$/i.exec(text)
  if (!m) return { line: text, postcode: null, city: null }
  return { line: m[1].trim() || null, postcode: m[2], city: m[3].trim() }
}

/** Code d'unité UN/ECE (recommandation 20) d'une unité saisie ; « pièce » (C62) par défaut. */
export function unitCode(unit: string): string {
  const u = unit.trim().toLowerCase().replace(/\.$/, "")
  const map: Record<string, string> = {
    h: "HUR", heure: "HUR", heures: "HUR", j: "DAY", jour: "DAY", jours: "DAY",
    m: "MTR", ml: "MTR", "m2": "MTK", "m²": "MTK", "m3": "MTQ", "m³": "MTQ",
    kg: "KGM", t: "TNE", tonne: "TNE", l: "LTR", litre: "LTR", km: "KMT",
    forfait: "C62", ft: "C62", ens: "C62", u: "C62", unité: "C62", pce: "C62", pièce: "C62",
  }
  return map[u] ?? "C62"
}

/** Données manquantes ou invalides qui empêchent un fichier exploitable (le PDF reste disponible). */
export function eInvoiceIssues(input: EInvoiceInput): EInvoiceIssue[] {
  const issues: EInvoiceIssue[] = []
  if (!input.seller.name.trim()) issues.push({ field: "seller.name", message: "Dénomination de l'entreprise manquante" })
  if (!/^\d{9}$/.test(digits(input.seller.siren))) issues.push({ field: "seller.siren", message: "SIRET de l'entreprise manquant (réglages de l'entreprise)" })
  if (!input.vatExempt && !cleanVat(input.seller.vatNumber)) issues.push({ field: "seller.vatNumber", message: "Numéro de TVA intracommunautaire de l'entreprise manquant (réglages de facturation)" })
  if (!splitFrenchAddress(input.seller.address).line && !splitFrenchAddress(input.seller.address).city) issues.push({ field: "seller.address", message: "Adresse de l'entreprise manquante" })
  if (!input.buyer.name.trim()) issues.push({ field: "buyer.name", message: "Nom du client manquant" })
  if (input.vatReverseCharge && !cleanVat(input.buyer.vatNumber)) issues.push({ field: "buyer.vatNumber", message: "Autoliquidation : numéro de TVA du client manquant (fiche client)" })
  if (input.lines.length === 0) issues.push({ field: "lines", message: "Aucune ligne" })
  if (input.kind === "CREDIT_NOTE" && !input.precedingInvoice) issues.push({ field: "precedingInvoice", message: "Avoir sans facture d'origine" })
  return issues
}

// ───────────────────────────── écriture XML ─────────────────────────────

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;")
// Caractères interdits en XML 1.0 (contrôles hors tabulation et retours à la ligne).
// eslint-disable-next-line no-control-regex
const text = (s: string) => esc(s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ""))
const amount = (cents: bigint) => {
  const neg = cents < BigInt(0), a = neg ? -cents : cents
  return `${neg ? "-" : ""}${a / BigInt(100)}.${(a % BigInt(100)).toString().padStart(2, "0")}`
}
const hundredths = (h: bigint) => amount(h) // quantité en centièmes : même écriture à deux décimales
const rate = (bp: number) => `${Math.floor(bp / 100)}.${String(bp % 100).padStart(2, "0")}`
const date102 = (d: Date) => `<udt:DateTimeString format="102">${d.toISOString().slice(0, 10).replace(/-/g, "")}</udt:DateTimeString>`

interface VatCategory { code: "S" | "AE" | "E" | "Z"; rateBp: number; reason: string | null; reasonCode: string | null }

function vatCategory(input: EInvoiceInput, rateBp: number): VatCategory {
  if (input.vatReverseCharge) return { code: "AE", rateBp: 0, reason: "Autoliquidation", reasonCode: "VATEX-EU-AE" }
  if (input.vatExempt) return { code: "E", rateBp: 0, reason: "TVA non applicable, art. 293 B du CGI", reasonCode: "VATEX-FR-FRANCHISE" }
  if (rateBp === 0) return { code: "Z", rateBp: 0, reason: null, reasonCode: null }
  return { code: "S", rateBp, reason: null, reasonCode: null }
}

/** Taxe dans l'ordre du schéma CII : montant, type, motif d'exonération, base, catégorie, code du motif, taux. */
function tradeTax(cat: VatCategory, opts: { tag?: string; calculated?: bigint; basis?: bigint } = {}): string {
  const tag = opts.tag ?? "ApplicableTradeTax"
  return `<ram:${tag}>${opts.calculated !== undefined ? `<ram:CalculatedAmount>${amount(opts.calculated)}</ram:CalculatedAmount>` : ""}<ram:TypeCode>VAT</ram:TypeCode>${cat.reason ? `<ram:ExemptionReason>${text(cat.reason)}</ram:ExemptionReason>` : ""}${opts.basis !== undefined ? `<ram:BasisAmount>${amount(opts.basis)}</ram:BasisAmount>` : ""}<ram:CategoryCode>${cat.code}</ram:CategoryCode>${cat.reasonCode ? `<ram:ExemptionReasonCode>${cat.reasonCode}</ram:ExemptionReasonCode>` : ""}<ram:RateApplicablePercent>${rate(cat.rateBp)}</ram:RateApplicablePercent></ram:${tag}>`
}

function party(tag: string, p: EInvoiceParty, franchise = false): string {
  const a = splitFrenchAddress(p.address)
  const siren = digits(p.siren), siret = digits(p.siret), vat = cleanVat(p.vatNumber)
  // Lot FX2 : SIRET de l'établissement en identifiant global (schéma 0009), avant le nom comme le veut l'ordre CII.
  return `<ram:${tag}>${/^\d{14}$/.test(siret) ? `<ram:GlobalID schemeID="0009">${siret}</ram:GlobalID>` : ""}<ram:Name>${text(p.name.trim())}</ram:Name>`
    + (/^\d{9}$/.test(siren) ? `<ram:SpecifiedLegalOrganization><ram:ID schemeID="0002">${siren}</ram:ID></ram:SpecifiedLegalOrganization>` : "")
    + `<ram:PostalTradeAddress>${a.postcode ? `<ram:PostcodeCode>${a.postcode}</ram:PostcodeCode>` : ""}${a.line ? `<ram:LineOne>${text(a.line)}</ram:LineOne>` : ""}${a.city ? `<ram:CityName>${text(a.city)}</ram:CityName>` : ""}<ram:CountryID>${vat && /^[A-Z]{2}/.test(vat) && !vat.startsWith("FR") ? vat.slice(0, 2) : "FR"}</ram:CountryID></ram:PostalTradeAddress>`
    // Lot PA1 : adresse électronique (BT-34 / BT-49) = SIREN au schéma 0225, celle de l'annuaire national qui sert au routage
    // entre plateformes agréées ; l'e-mail ne sert qu'à défaut de SIREN (une seule adresse admise par EN 16931).
    + (/^\d{9}$/.test(siren) ? `<ram:URIUniversalCommunication><ram:URIID schemeID="0225">${siren}</ram:URIID></ram:URIUniversalCommunication>`
      : p.email?.trim() ? `<ram:URIUniversalCommunication><ram:URIID schemeID="EM">${text(p.email.trim())}</ram:URIID></ram:URIUniversalCommunication>` : "")
    + (vat ? `<ram:SpecifiedTaxRegistration><ram:ID schemeID="VA">${text(vat)}</ram:ID></ram:SpecifiedTaxRegistration>` : "")
    // Franchise en base sans numéro de TVA : SIREN comme identifiant fiscal (BT-32), exigé pour la catégorie E (BR-E-02).
    + (!vat && franchise && /^\d{9}$/.test(siren) ? `<ram:SpecifiedTaxRegistration><ram:ID schemeID="FC">${siren}</ram:ID></ram:SpecifiedTaxRegistration>` : "")
    + `</ram:${tag}>`
}

/** Cadre de facturation (BT-23, règle BR-FR-08) : S1 = dépôt d'une facture de prestation de services. */
export const BILLING_FRAMEWORK = "S1"

/**
 * Lot PA1 — mentions de paiement exigées en notes codées par la règle BR-FR-05 (BT-22) :
 * PMD pénalités de retard, PMT indemnité forfaitaire de recouvrement, AAB escompte.
 * Reprend la phrase de la mention légale de la société quand elle traite du sujet, sinon le texte légal par défaut.
 */
export function legalPaymentNotes(notes: string[]): { code: "PMD" | "PMT" | "AAB"; content: string }[] {
  const sentences = notes.flatMap((n) => n.split(/(?<=\.)\s+/)).map((x) => x.trim()).filter(Boolean)
  const find = (re: RegExp) => sentences.find((x) => re.test(x))
  return [
    { code: "PMD", content: find(/p[ée]nalit[ée]s?/i) ?? "En cas de retard de paiement, pénalités de retard au taux de 3 fois le taux d'intérêt légal, exigibles sans rappel." },
    { code: "PMT", content: find(/recouvrement/i) ?? "Indemnité forfaitaire pour frais de recouvrement de 40 € (art. L441-10 et D441-5 du Code de commerce)." },
    { code: "AAB", content: find(/escompte/i) ?? "Pas d'escompte pour paiement anticipé." },
  ]
}

export interface FacturXResult { xml: string; totals: DocumentTotals }

/** XML Factur-X (profil EN 16931) ; montants identiques au PDF (même calcul). */
export function buildFacturXml(input: EInvoiceInput): FacturXResult {
  const totals = computeDocumentTotals(input.lines.map((l) => l.input), { globalDiscountBp: input.globalDiscountBp, vatReverseCharge: input.vatReverseCharge })
  const lineXml = input.lines.map((l, i) => {
    const c = totals.lines[i]
    const negative = l.input.unitPriceCents < BigInt(0)
    const qty = negative ? -l.input.quantityHundredths : l.input.quantityHundredths
    const price = negative ? -l.input.unitPriceCents : l.input.unitPriceCents
    const lineDiscount = c.grossCents - c.lineHTCents
    const cat = vatCategory(input, c.vatRateBp)
    return `<ram:IncludedSupplyChainTradeLineItem>`
      + `<ram:AssociatedDocumentLineDocument><ram:LineID>${i + 1}</ram:LineID></ram:AssociatedDocumentLineDocument>`
      + `<ram:SpecifiedTradeProduct><ram:Name>${text(l.designation.trim() || "Prestation")}</ram:Name>${l.description?.trim() ? `<ram:Description>${text(l.description.trim())}</ram:Description>` : ""}</ram:SpecifiedTradeProduct>`
      + `<ram:SpecifiedLineTradeAgreement><ram:NetPriceProductTradePrice><ram:ChargeAmount>${amount(price)}</ram:ChargeAmount></ram:NetPriceProductTradePrice></ram:SpecifiedLineTradeAgreement>`
      + `<ram:SpecifiedLineTradeDelivery><ram:BilledQuantity unitCode="${unitCode(l.unit)}">${hundredths(qty)}</ram:BilledQuantity></ram:SpecifiedLineTradeDelivery>`
      + `<ram:SpecifiedLineTradeSettlement>${tradeTax(cat)}`
      + (lineDiscount !== BigInt(0) ? `<ram:SpecifiedTradeAllowanceCharge><ram:ChargeIndicator><udt:Indicator>false</udt:Indicator></ram:ChargeIndicator><ram:ActualAmount>${amount(lineDiscount)}</ram:ActualAmount><ram:Reason>Remise</ram:Reason></ram:SpecifiedTradeAllowanceCharge>` : "")
      + `<ram:SpecifiedTradeSettlementLineMonetarySummation><ram:LineTotalAmount>${amount(c.lineHTCents)}</ram:LineTotalAmount></ram:SpecifiedTradeSettlementLineMonetarySummation></ram:SpecifiedLineTradeSettlement>`
      + `</ram:IncludedSupplyChainTradeLineItem>`
  }).join("")

  // Remise globale répartie par taux (base avant remise − base après remise).
  const allowanceByRate = new Map<number, bigint>()
  for (const c of totals.lines) allowanceByRate.set(c.vatRateBp, (allowanceByRate.get(c.vatRateBp) ?? BigInt(0)) + (c.lineHTCents - c.netCents))
  const allowances = [...allowanceByRate].filter(([, a]) => a !== BigInt(0)).sort(([a], [b]) => a - b)
  const allowanceXml = allowances.map(([bp, a]) => `<ram:SpecifiedTradeAllowanceCharge><ram:ChargeIndicator><udt:Indicator>false</udt:Indicator></ram:ChargeIndicator><ram:ActualAmount>${amount(a)}</ram:ActualAmount><ram:Reason>Remise globale</ram:Reason>${tradeTax(vatCategory(input, bp), { tag: "CategoryTradeTax" })}</ram:SpecifiedTradeAllowanceCharge>`).join("")

  // Ventilation de TVA par catégorie et taux (autoliquidation et franchise : une seule ligne à 0 %).
  const breakdown = new Map<string, { cat: VatCategory; base: bigint; vat: bigint }>()
  for (const v of totals.vatSummary) {
    const cat = vatCategory(input, v.vatRateBp), key = `${cat.code}|${cat.rateBp}`
    const row = breakdown.get(key) ?? { cat, base: BigInt(0), vat: BigInt(0) }
    row.base += v.baseCents; row.vat += v.vatCents
    breakdown.set(key, row)
  }
  const taxXml = [...breakdown.values()].map((r) => tradeTax(r.cat, { calculated: r.vat, basis: r.base })).join("")

  const iban = input.iban?.replace(/\s/g, "").toUpperCase() ?? ""
  const payment = iban
    ? `<ram:SpecifiedTradeSettlementPaymentMeans><ram:TypeCode>58</ram:TypeCode><ram:PayeePartyCreditorFinancialAccount><ram:IBANID>${text(iban)}</ram:IBANID></ram:PayeePartyCreditorFinancialAccount>${input.bic?.trim() ? `<ram:PayeeSpecifiedCreditorFinancialInstitution><ram:BICID>${text(input.bic.replace(/\s/g, "").toUpperCase())}</ram:BICID></ram:PayeeSpecifiedCreditorFinancialInstitution>` : ""}</ram:SpecifiedTradeSettlementPaymentMeans>`
    : ""
  const termsBody = input.kind === "CREDIT_NOTE" ? "" : `${input.paymentTerms?.trim() ? `<ram:Description>${text(input.paymentTerms.trim())}</ram:Description>` : ""}${input.dueDate ? `<ram:DueDateDateTime>${date102(input.dueDate)}</ram:DueDateDateTime>` : ""}`
  const terms = termsBody ? `<ram:SpecifiedTradePaymentTerms>${termsBody}</ram:SpecifiedTradePaymentTerms>` : ""
  const allowanceTotal = allowances.reduce((s, [, a]) => s + a, BigInt(0))

  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n`
    + `<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100" xmlns:qdt="urn:un:unece:uncefact:data:standard:QualifiedDataType:100" xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100" xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100">`
    + `<rsm:ExchangedDocumentContext><ram:BusinessProcessSpecifiedDocumentContextParameter><ram:ID>${BILLING_FRAMEWORK}</ram:ID></ram:BusinessProcessSpecifiedDocumentContextParameter><ram:GuidelineSpecifiedDocumentContextParameter><ram:ID>${FACTURX_GUIDELINE}</ram:ID></ram:GuidelineSpecifiedDocumentContextParameter></rsm:ExchangedDocumentContext>`
    + `<rsm:ExchangedDocument><ram:ID>${text(input.number)}</ram:ID><ram:TypeCode>${TYPE_CODE[input.kind]}</ram:TypeCode><ram:IssueDateTime>${date102(input.issueDate)}</ram:IssueDateTime>`
    + input.notes.filter((n) => n.trim()).map((n) => `<ram:IncludedNote><ram:Content>${text(n.trim())}</ram:Content></ram:IncludedNote>`).join("")
    + legalPaymentNotes(input.notes).map((n) => `<ram:IncludedNote><ram:Content>${text(n.content)}</ram:Content><ram:SubjectCode>${n.code}</ram:SubjectCode></ram:IncludedNote>`).join("")
    + `</rsm:ExchangedDocument>`
    + `<rsm:SupplyChainTradeTransaction>${lineXml}`
    + `<ram:ApplicableHeaderTradeAgreement>${party("SellerTradeParty", input.seller, input.vatExempt)}${party("BuyerTradeParty", input.buyer)}${input.purchaseOrderRef?.trim() ? `<ram:BuyerOrderReferencedDocument><ram:IssuerAssignedID>${text(input.purchaseOrderRef.trim())}</ram:IssuerAssignedID></ram:BuyerOrderReferencedDocument>` : ""}</ram:ApplicableHeaderTradeAgreement>`
    + `<ram:ApplicableHeaderTradeDelivery/>`
    + `<ram:ApplicableHeaderTradeSettlement><ram:InvoiceCurrencyCode>EUR</ram:InvoiceCurrencyCode>${payment}${taxXml}${allowanceXml}${terms}`
    + `<ram:SpecifiedTradeSettlementHeaderMonetarySummation><ram:LineTotalAmount>${amount(totals.subtotalCents)}</ram:LineTotalAmount>${allowanceTotal !== BigInt(0) ? `<ram:AllowanceTotalAmount>${amount(allowanceTotal)}</ram:AllowanceTotalAmount>` : ""}<ram:TaxBasisTotalAmount>${amount(totals.totalHTCents)}</ram:TaxBasisTotalAmount><ram:TaxTotalAmount currencyID="EUR">${amount(totals.totalVATCents)}</ram:TaxTotalAmount><ram:GrandTotalAmount>${amount(totals.totalTTCCents)}</ram:GrandTotalAmount><ram:DuePayableAmount>${amount(totals.totalTTCCents)}</ram:DuePayableAmount></ram:SpecifiedTradeSettlementHeaderMonetarySummation>`
    + (input.precedingInvoice ? `<ram:InvoiceReferencedDocument><ram:IssuerAssignedID>${text(input.precedingInvoice.number)}</ram:IssuerAssignedID><ram:FormattedIssueDateTime><qdt:DateTimeString format="102">${input.precedingInvoice.issueDate.toISOString().slice(0, 10).replace(/-/g, "")}</qdt:DateTimeString></ram:FormattedIssueDateTime></ram:InvoiceReferencedDocument>` : "")
    + `</ram:ApplicableHeaderTradeSettlement></rsm:SupplyChainTradeTransaction></rsm:CrossIndustryInvoice>\n`
  return { xml, totals }
}
