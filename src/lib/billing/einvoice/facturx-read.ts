/**
 * Facture électronique, lot FX2 — réception : lecture d'une facture fournisseur au format Factur-X / ZUGFeRD (PDF avec
 * XML CII joint) ou d'un XML CII seul. Les données structurées de la pièce remplacent la lecture automatique (OCR) :
 * aucun envoi à un service extérieur, montants exacts. Rien n'est enregistré ici ; la validation reste humaine.
 * Ne lève jamais : un fichier illisible ou sans XML renvoie null et le parcours habituel continue.
 */
import { inflateSync } from "node:zlib"
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, PDFString, PDFHexString, type PDFObject } from "pdf-lib"
import type { OcrExtraction } from "@/lib/accounting/c5/ocr-provider"

/** Noms de fichiers joints reconnus (Factur-X, ZUGFeRD 2.x et 1.0, XRechnung en CII). */
const XML_NAMES = ["factur-x.xml", "zugferd-invoice.xml", "xrechnung.xml", "ZUGFeRD-invoice.xml"]
const MAX_XML_BYTES = 5 * 1024 * 1024

const asText = (o: PDFObject | undefined) => (o instanceof PDFString || o instanceof PDFHexString ? o.decodeText() : null)

function streamBytes(s: PDFRawStream): Uint8Array | null {
  const filter = s.dict.lookup(PDFName.of("Filter"))
  const name = filter instanceof PDFName ? filter.asString() : filter instanceof PDFArray && filter.size() === 1 ? (filter.lookup(0) as PDFName).asString() : filter ? "?" : null
  if (name === null) return s.contents
  if (name === "/FlateDecode") return inflateSync(Buffer.from(s.contents), { maxOutputLength: MAX_XML_BYTES })
  return null
}

function fileSpecXml(spec: PDFDict): { name: string; bytes: Uint8Array } | null {
  const name = asText(spec.lookup(PDFName.of("UF"))) ?? asText(spec.lookup(PDFName.of("F")))
  if (!name || !XML_NAMES.some((n) => n.toLowerCase() === name.toLowerCase())) return null
  const ef = spec.lookup(PDFName.of("EF"))
  if (!(ef instanceof PDFDict)) return null
  const stream = ef.lookup(PDFName.of("F")) ?? ef.lookup(PDFName.of("UF"))
  if (!(stream instanceof PDFRawStream)) return null
  const bytes = streamBytes(stream)
  return bytes && bytes.length <= MAX_XML_BYTES ? { name, bytes } : null
}

function walkNameTree(node: PDFDict, out: PDFDict[], depth = 0): void {
  if (depth > 8) return
  const names = node.lookup(PDFName.of("Names"))
  if (names instanceof PDFArray) for (let i = 1; i < names.size() && out.length < 50; i += 2) { const v = names.lookup(i); if (v instanceof PDFDict) out.push(v) }
  const kids = node.lookup(PDFName.of("Kids"))
  if (kids instanceof PDFArray) for (let i = 0; i < kids.size(); i++) { const k = kids.lookup(i); if (k instanceof PDFDict) walkNameTree(k, out, depth + 1) }
}

/** XML de facture joint à un PDF (fichiers associés /AF puis fichiers incorporés), ou null. */
export async function embeddedInvoiceXml(pdf: Uint8Array): Promise<string | null> {
  try {
    const doc = await PDFDocument.load(pdf, { ignoreEncryption: true, updateMetadata: false, throwOnInvalidObject: false })
    const specs: PDFDict[] = []
    const af = doc.catalog.lookup(PDFName.of("AF"))
    if (af instanceof PDFArray) for (let i = 0; i < af.size(); i++) { const v = af.lookup(i); if (v instanceof PDFDict) specs.push(v) }
    const names = doc.catalog.lookup(PDFName.of("Names"))
    const embedded = names instanceof PDFDict ? names.lookup(PDFName.of("EmbeddedFiles")) : undefined
    if (embedded instanceof PDFDict) walkNameTree(embedded, specs)
    for (const spec of specs) {
      const f = fileSpecXml(spec)
      if (f) return new TextDecoder("utf-8").decode(f.bytes).replace(/^﻿/, "")
    }
    return null
  } catch {
    return null
  }
}

export interface ReceivedInvoice {
  typeCode: string
  number: string
  issueDate: string | null
  dueDate: string | null
  sellerName: string | null
  sellerSiret: string | null
  sellerSiren: string | null
  sellerVat: string | null
  currency: string
  htCents: bigint | null
  vatCents: bigint | null
  ttcCents: bigint | null
  vatRateBp: number | null
}

const decode = (s: string) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, "&").trim()
/** Bloc `<préfixe:Nom …>…</préfixe:Nom>` (préfixe d'espace de noms quelconque), premier trouvé. */
function block(xml: string, name: string): string | null {
  const m = new RegExp(`<(?:[\\w.-]+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w.-]+:)?${name}>`).exec(xml)
  return m ? m[1] : null
}
function blocks(xml: string, name: string): string[] {
  return [...xml.matchAll(new RegExp(`<(?:[\\w.-]+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w.-]+:)?${name}>`, "g"))].map((m) => m[1])
}
function leaf(xml: string | null, name: string): string | null {
  if (!xml) return null
  const v = block(xml, name)
  return v === null ? null : decode(v) || null
}
function leafWithAttr(xml: string | null, name: string): { value: string; attrs: string }[] {
  if (!xml) return []
  return [...xml.matchAll(new RegExp(`<(?:[\\w.-]+:)?${name}(\\s[^>]*)?>([^<]*)</(?:[\\w.-]+:)?${name}>`, "g"))].map((m) => ({ attrs: m[1] ?? "", value: decode(m[2]) }))
}
function date102(xml: string | null): string | null {
  const v = leaf(xml, "DateTimeString")
  return v && /^\d{8}$/.test(v) ? `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}` : null
}
function cents(v: string | null): bigint | null {
  if (v === null || !/^-?\d+(\.\d+)?$/.test(v)) return null
  const neg = v.startsWith("-"); const [i, f = ""] = v.replace("-", "").split(".")
  const c = BigInt(i) * BigInt(100) + BigInt((f + "00").slice(0, 2)) + (Number(f.slice(2, 3) || "0") >= 5 ? BigInt(1) : BigInt(0))
  return neg ? -c : c
}

/** Lecture d'une facture CII (CrossIndustryInvoice) ; null si ce n'en est pas une ou si l'essentiel manque. */
export function parseCiiInvoice(xml: string): ReceivedInvoice | null {
  if (xml.length > MAX_XML_BYTES || !/<(?:[\w.-]+:)?CrossIndustryInvoice[\s>]/.test(xml)) return null
  const doc = block(xml, "ExchangedDocument")
  const number = leaf(doc, "ID")
  if (!number) return null
  const typeCode = leaf(doc, "TypeCode") ?? "380"
  const seller = block(xml, "SellerTradeParty")
  const legal = block(seller ?? "", "SpecifiedLegalOrganization")
  const ids = [...leafWithAttr(legal, "ID"), ...leafWithAttr(seller, "ID"), ...leafWithAttr(seller, "GlobalID")]
  const digits = ids.map((i) => i.value.replace(/\s/g, ""))
  const sellerSiret = digits.find((d) => /^\d{14}$/.test(d)) ?? null
  const sellerSiren = digits.find((d) => /^\d{9}$/.test(d)) ?? (sellerSiret ? sellerSiret.slice(0, 9) : null)
  const vat = blocks(seller ?? "", "SpecifiedTaxRegistration").map((r) => leafWithAttr(r, "ID")[0]).find((i) => i && /schemeID="VA"/.test(i.attrs))
  const settlement = block(xml, "ApplicableHeaderTradeSettlement")
  const summation = block(settlement ?? "", "SpecifiedTradeSettlementHeaderMonetarySummation")
  const currency = leaf(settlement, "InvoiceCurrencyCode") ?? "EUR"
  const taxTotals = leafWithAttr(summation, "TaxTotalAmount")
  const taxTotal = taxTotals.find((t) => t.attrs.includes(`"${currency}"`)) ?? taxTotals[0]
  const ht = cents(leaf(summation, "TaxBasisTotalAmount"))
  const ttc = cents(leaf(summation, "GrandTotalAmount"))
  let vatC = taxTotal ? cents(taxTotal.value) : null
  if (vatC === null && ht !== null && ttc !== null) vatC = ttc - ht
  // Taux unique seulement : plusieurs taux ⇒ null (la ventilation reste à saisir par un humain).
  const rates = [...new Set(blocks(settlement ?? "", "ApplicableTradeTax").map((t) => leaf(t, "RateApplicablePercent")).filter((r): r is string => r !== null))]
  const vatRateBp = rates.length === 1 && /^\d+(\.\d+)?$/.test(rates[0]) ? Math.round(Number(rates[0]) * 100) : null
  const due = block(settlement ?? "", "DueDateDateTime")
  return {
    typeCode, number: number.slice(0, 64), issueDate: date102(block(doc ?? "", "IssueDateTime")), dueDate: due ? date102(due) : null,
    sellerName: leaf(seller, "Name")?.slice(0, 200) ?? null, sellerSiret, sellerSiren, sellerVat: vat?.value.replace(/\s/g, "").toUpperCase() ?? null,
    currency, htCents: ht, vatCents: vatC, ttcCents: ttc, vatRateBp,
  }
}

/** Lot FX3 — ligne d'article lue dans le XML (même forme que la lecture des lignes d'un achat importé). */
export interface EInvoiceLine {
  reference: string | null
  designation: string
  /** Quantité en millièmes d'unité, null si absente, nulle ou négative. */
  quantityMilli: number | null
  /** Prix unitaire HT en centimes, null s'il ne tombe pas juste au centime. */
  unitPriceCents: number | null
}
export const MAX_EINVOICE_LINES = 60

const decimal = (v: string | null): number | null => (v !== null && /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : null)
/** Centimes exacts, ou null si la valeur ne tombe pas juste au centime : jamais un prix arrondi inventé. */
function exactCents(n: number): number | null {
  const c = Math.round(n * 100)
  return Math.abs(n * 100 - c) < 1e-6 ? c : null
}

/**
 * Lignes d'articles d'une facture CII (désignation, référence vendeur, quantité facturée, prix unitaire net HT).
 * Prix unitaire = total de ligne ÷ quantité s'il tombe juste au centime ; à défaut, prix net ÷ quantité de base (BT-149).
 * Une ligne sans désignation est ignorée ; 60 lignes au plus. Sert de proposition : chaque ligne reste vérifiée à la main.
 */
export function parseCiiLines(xml: string): EInvoiceLine[] {
  if (xml.length > MAX_XML_BYTES || !/<(?:[\w.-]+:)?CrossIndustryInvoice[\s>]/.test(xml)) return []
  const out: EInvoiceLine[] = []
  for (const item of blocks(xml, "IncludedSupplyChainTradeLineItem")) {
    if (out.length >= MAX_EINVOICE_LINES) break
    const product = block(item, "SpecifiedTradeProduct")
    const designation = (leaf(product, "Name") ?? "").replace(/\s+/g, " ").trim().slice(0, 500)
    if (!designation) continue
    const reference = (leaf(product, "SellerAssignedID") ?? "").trim().slice(0, 64) || null
    const q = decimal(leaf(block(item, "SpecifiedLineTradeDelivery"), "BilledQuantity"))
    const quantityMilli = q !== null && q > 0 && q <= 1_000_000 ? Math.round(q * 1000) : null
    // Prix réellement payé d'abord (total de ligne, remises de ligne comprises, ÷ quantité), s'il tombe juste au centime ;
    // à défaut, prix net ÷ quantité de base (BT-146 / BT-149).
    const total = decimal(leaf(block(item, "SpecifiedTradeSettlementLineMonetarySummation"), "LineTotalAmount"))
    let unitPriceCents = total !== null && total >= 0 && total <= 20_000_000 && q !== null && q > 0 ? exactCents(total / q) : null
    if (unitPriceCents === null) {
      const net = block(item, "NetPriceProductTradePrice")
      const charge = decimal(leaf(net, "ChargeAmount"))
      const basis = decimal(leaf(net, "BasisQuantity")) ?? 1
      unitPriceCents = charge !== null && charge >= 0 && charge <= 20_000_000 && basis > 0 ? exactCents(charge / basis) : null
    }
    out.push({ reference, designation, quantityMilli, unitPriceCents })
  }
  return out
}

/** Même forme que la lecture automatique : le formulaire de saisie et l'enregistrement ne changent pas. */
export function receivedToExtraction(r: ReceivedInvoice): OcrExtraction {
  const abs = (c: bigint | null) => (c === null ? null : c < BigInt(0) ? -c : c)
  const sure = 1
  return {
    supplier: r.sellerName, siret: r.sellerSiret, invoiceNumber: r.number, date: r.issueDate,
    totalHTCents: abs(r.htCents), vatCents: abs(r.vatCents), totalTTCCents: abs(r.ttcCents), vatRateBp: r.vatRateBp, category: null,
    confidence: { supplier: sure, siret: r.sellerSiret ? sure : 0, invoiceNumber: sure, date: r.issueDate ? sure : 0, amountHT: sure, vatAmount: sure, amountTTC: sure, vatRate: r.vatRateBp === null ? 0 : sure, category: 0 },
    amountsAdjusted: false, rawText: "",
  }
}

/** Facture électronique reçue (PDF Factur-X/ZUGFeRD ou XML CII seul) → extraction ; null sinon ou si la devise n'est pas l'euro. */
export async function readReceivedEInvoice(file: { data: Uint8Array; mime: string }): Promise<{ extraction: OcrExtraction; invoice: ReceivedInvoice; lines: EInvoiceLine[] } | null> {
  const head = new TextDecoder("utf-8").decode(file.data.subarray(0, 512)).replace(/^﻿/, "").trimStart()
  const xml = file.mime === "application/pdf" ? await embeddedInvoiceXml(file.data) : head.startsWith("<") ? new TextDecoder("utf-8").decode(file.data) : null
  if (!xml) return null
  const invoice = parseCiiInvoice(xml)
  if (!invoice || invoice.currency !== "EUR") return null
  return { extraction: receivedToExtraction(invoice), invoice, lines: parseCiiLines(xml) }
}
