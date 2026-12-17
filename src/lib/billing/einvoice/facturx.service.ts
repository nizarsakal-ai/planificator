/**
 * Facture électronique, lot FX1 — données d'une pièce émise pour son XML Factur-X. Lecture seule, bornée à la société
 * de la session. Même source que le PDF : identités et mentions FIGÉES au snapshot d'émission (pièce émise avant le
 * snapshot : fiches actuelles) ; montants recalculés et contrôlés comme pour le PDF (pièce incohérente refusée).
 */
import type { Prisma, PrismaClient } from "@prisma/client"
import { decimalToCents, storedVatRateToBp } from "@/lib/billing/money"
import { getBillingSettings, sirenFromSiret } from "@/lib/billing/settings"
import { assertStoredTotalsMatch } from "@/lib/billing/document-integrity"
import { legalMentions, VAT_EXEMPT_MENTION, type PdfParty } from "@/lib/billing/pdf/document-data"
import { readDocumentSnapshot } from "@/lib/billing/pdf/document-snapshot"
import { buildFacturXml, eInvoiceIssues, type EInvoiceInput, type EInvoiceIssue, type EInvoiceKind, type EInvoiceParty } from "./facturx.core"

type Db = PrismaClient | Prisma.TransactionClient

const IDENTITY = /^(SIRET|SIREN|RCS|RM|TVA|Identifiant)\b|au capital de|^(SAS|SASU|SARL|EURL|EI|EIRL|SA|SNC|SCI|SCOP|Micro)\b/i
const CONTACT = /@|^\+?[\d\s.()-]{8,}$/

/** Lignes d'identité d'une partie figée (`sellerParty` / `buyerParty`) → identité structurée. */
export function partyFromLines(p: PdfParty): EInvoiceParty {
  const find = (re: RegExp) => { for (const l of p.lines) { const m = re.exec(l.trim()); if (m) return m[1] } return null }
  const siret = find(/^SIRET\s+(\d{14})$/)
  const siren = find(/^SIREN\s+(\d{9})$/) ?? sirenFromSiret(siret)
  const vatNumber = find(/^TVA intracommunautaire\s+(\S+)$/)
  const email = p.lines.find((l) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(l.trim()))?.trim() ?? null
  const first = p.lines[0]?.trim() ?? ""
  const address = first && !IDENTITY.test(first) && !CONTACT.test(first) ? first : null
  return { name: p.name, address, siret, siren, vatNumber, email }
}

/** IBAN et BIC de la mention de règlement figée (« Règlement par virement : IBAN … — BIC … »). */
export function bankFromMentions(mentions: readonly string[]): { iban: string; bic: string | null } | null {
  for (const m of mentions) {
    const r = /IBAN\s+([A-Z]{2}[0-9A-Z ]{10,40}?)(?:\s+—\s+BIC\s+([0-9A-Z]{8,11}))?\s*$/i.exec(m)
    if (r) return { iban: r[1].replace(/\s/g, ""), bic: r[2] ?? null }
  }
  return null
}

/** Conditions de paiement de la mention figée (« Conditions de paiement : … » ou « Paiement à N jours. »). */
export function termsFromMentions(mentions: readonly string[]): string | null {
  for (const m of mentions) {
    const c = /^Conditions de paiement : (.+)$/.exec(m)
    if (c) return c[1].trim()
    if (/^Paiement à \d+ jours\.?$/.test(m)) return m.replace(/\.$/, "")
  }
  return null
}

export type FacturXOutcome =
  | { status: "NOT_FOUND" }
  | { status: "DRAFT" }
  | { status: "INCOMPLETE"; number: string; issues: EInvoiceIssue[] }
  | { status: "OK"; number: string; title: string; issueDate: Date; xml: string }

export async function buildFacturX(db: Db, companyId: string, invoiceId: string): Promise<FacturXOutcome> {
  const inv = await db.invoice.findFirst({
    where: { id: invoiceId, companyId },
    select: {
      number: true, status: true, kind: true, issueDate: true, dueDate: true, globalDiscountBp: true, vatReverseCharge: true, totalHT: true, totalVAT: true, totalTTC: true,
      paymentTerms: true, clientPurchaseOrderRef: true, subject: true,
      company: { select: { name: true, address: true, siret: true, email: true, phone: true } },
      client: { select: { name: true, address: true, siret: true, vatNumber: true, email: true } },
      creditedInvoice: { select: { number: true, issueDate: true } },
      lines: { orderBy: { position: "asc" }, select: { designation: true, description: true, unit: true, quantity: true, unitPrice: true, vatRate: true, lineHT: true, discountBp: true, deductsDepositId: true } },
    },
  })
  if (!inv) return { status: "NOT_FOUND" }
  if (inv.status === "DRAFT") return { status: "DRAFT" }
  // Même contrôle que le PDF : une pièce émise dont les totaux stockés diffèrent du recalcul lève DocumentIntegrityError.
  assertStoredTotalsMatch({ number: inv.number, status: inv.status, globalDiscountBp: inv.globalDiscountBp, vatReverseCharge: inv.vatReverseCharge, totalHT: inv.totalHT, totalVAT: inv.totalVAT, totalTTC: inv.totalTTC, lines: inv.lines })
  const snapshot = await readDocumentSnapshot(db, companyId, invoiceId)
  const kind: EInvoiceKind = inv.kind === "CREDIT_NOTE" ? "CREDIT_NOTE" : inv.kind === "DEPOSIT" ? "DEPOSIT" : "INVOICE"

  let seller: EInvoiceParty, buyer: EInvoiceParty, mentions: string[], bank: { iban: string; bic: string | null } | null, vatExempt: boolean, sellerVat: string | null
  let purchaseOrderRef: string | null, subject: string | null, precedingInvoice: EInvoiceInput["precedingInvoice"], paymentTerms: string | null
  if (snapshot) {
    seller = partyFromLines(snapshot.seller); buyer = partyFromLines(snapshot.buyer)
    mentions = [...snapshot.document.mentions]
    bank = snapshot.document.bank ?? bankFromMentions(mentions)
    vatExempt = mentions.includes(VAT_EXEMPT_MENTION)
    sellerVat = seller.vatNumber
    purchaseOrderRef = snapshot.document.clientPurchaseOrderRef ?? null
    subject = snapshot.document.subject
    precedingInvoice = snapshot.document.creditedInvoice ? { number: snapshot.document.creditedInvoice.number, issueDate: new Date(snapshot.document.creditedInvoice.issueDate) } : null
    paymentTerms = termsFromMentions(mentions)
  } else {
    const s = await getBillingSettings(db, companyId)
    seller = { name: inv.company.name, address: inv.company.address, siret: inv.company.siret, siren: sirenFromSiret(inv.company.siret), vatNumber: s.vatNumber, email: inv.company.email }
    const id = (inv.client.siret ?? "").replace(/\s/g, "")
    buyer = { name: inv.client.name, address: inv.client.address, siret: /^\d{14}$/.test(id) ? id : null, siren: /^\d{9}$/.test(id) ? id : sirenFromSiret(id), vatNumber: inv.client.vatNumber, email: inv.client.email }
    vatExempt = !s.vatNumber && decimalToCents(inv.totalVAT) === BigInt(0) && !inv.vatReverseCharge
    mentions = legalMentions(s, { vatReverseCharge: inv.vatReverseCharge, paymentTerms: inv.paymentTerms, kind: kind === "CREDIT_NOTE" ? "credit" : "invoice", vatExempt })
    bank = s.iban ? { iban: s.iban, bic: s.bic } : null
    sellerVat = s.vatNumber
    purchaseOrderRef = inv.clientPurchaseOrderRef; subject = inv.subject
    precedingInvoice = inv.creditedInvoice ? { number: inv.creditedInvoice.number, issueDate: inv.creditedInvoice.issueDate } : null
    paymentTerms = inv.paymentTerms ?? termsFromMentions(mentions)
  }

  const input: EInvoiceInput = {
    number: inv.number, kind, issueDate: inv.issueDate, dueDate: kind === "CREDIT_NOTE" ? null : inv.dueDate,
    seller: { ...seller, vatNumber: sellerVat }, buyer,
    lines: inv.lines.map((l) => ({
      designation: l.designation, description: l.description, unit: l.unit,
      input: { quantityHundredths: decimalToCents(l.quantity), unitPriceCents: decimalToCents(l.unitPrice), discountBp: l.discountBp, vatRateBp: storedVatRateToBp(l.vatRate), excludeGlobalDiscount: !!l.deductsDepositId },
    })),
    globalDiscountBp: inv.globalDiscountBp, vatReverseCharge: inv.vatReverseCharge, vatExempt,
    paymentTerms, iban: bank?.iban ?? null, bic: bank?.bic ?? null, purchaseOrderRef, precedingInvoice,
    notes: [...(subject ? [`Objet : ${subject}`] : []), ...mentions.filter((m) => !/IBAN/.test(m))],
  }
  const issues = eInvoiceIssues(input)
  if (issues.length > 0) return { status: "INCOMPLETE", number: inv.number, issues }
  const title = kind === "CREDIT_NOTE" ? "Avoir" : kind === "DEPOSIT" ? "Facture d'acompte" : "Facture"
  return { status: "OK", number: inv.number, title, issueDate: inv.issueDate, xml: buildFacturXml(input).xml }
}

/** Lot PA10 — SIREN du client tel qu'il figurera dans la facture électronique (identité figée, sinon fiche client). */
export async function buyerSiren(db: Db, companyId: string, invoiceId: string): Promise<string | null> {
  const inv = await db.invoice.findFirst({ where: { id: invoiceId, companyId }, select: { client: { select: { siret: true } } } })
  if (!inv) return null
  const snapshot = await readDocumentSnapshot(db, companyId, invoiceId)
  if (snapshot) return partyFromLines(snapshot.buyer).siren
  return sirenFromSiret(inv.client.siret)
}
