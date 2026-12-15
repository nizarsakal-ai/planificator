// SPEC-INVOICE-IMPORT-001 — extraction des champs d'une pièce PDF ou image.
// 1) PDF avec couche texte : lecture `unpdf` (lecteur existant) + heuristiques ; rien n'est inventé (champ absent ⇒ à saisir).
// 2) PDF scanné ou image : OCR EXISTANT des factures fournisseurs (`getOcrProvider`, drapeau BILLING_OCR_ENABLED), appelé tel quel.
//    Cet OCR identifie l'ÉMETTEUR : s'il n'est pas la société, la pièce est une facture fournisseur (orientée vers le parcours dédié).
// Aucune écriture en base ici.
import { extractPdfTextLayer } from "@/lib/acquisition/extraction/pdf-text-extract"
import { OcrError, getOcrProvider, type OcrExtraction } from "@/lib/accounting/c5/ocr-provider"
import { completeAmounts, nameKey, parseImportAmount, parseImportDate } from "./normalize"
import type { ImportRowKind } from "./types"

export interface ExtractedDocument {
  kind: ImportRowKind | null
  number: string | null
  issueDate: string | null
  dueDate: string | null
  htCents: bigint | null
  vatCents: bigint | null
  ttcCents: bigint | null
  /** Émetteur lu par l'OCR (jamais utilisé comme client). */
  issuerName: string | null
  issuerSiret: string | null
  creditedNumber: string | null
  text: string
  method: "TEXT" | "OCR" | "NONE"
  note: string | null
}

const AMOUNT = String.raw`(-?\d{1,3}(?:[   .]?\d{3})*(?:[.,]\d{2}))\s*(?:€|EUR)?`
const DATE = String.raw`(\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}|\d{4}-\d{2}-\d{2})`

// Un nombre suivi de « % » est un taux (« TVA 20,00 % 200,00 »), jamais un montant : il est sauté, le montant est le nombre suivant.
const RATE = String.raw`(?:\(?\d{1,2}(?:[.,]\d{1,2})?\s*%\)?[^\d\n-]{0,20})?`
function firstAmount(text: string, labels: string): bigint | null {
  const m = new RegExp(`(?:${labels})[^\\d\\n-]{0,40}${RATE}${AMOUNT}(?!\\s*%)`, "i").exec(text)
  return m ? parseImportAmount(m[1]) : null
}
/** Première date derrière un libellé ; les libellés sont essayés dans l'ordre donné (du plus précis au plus général). */
function firstDate(text: string, labelsByPriority: string[]): string | null {
  for (const labels of labelsByPriority) {
    const m = new RegExp(`(?:${labels})[^\\d\\n]{0,30}${DATE}`, "i").exec(text)
    const d = m ? parseImportDate(m[1]) : null
    if (d) return d
  }
  return null
}
// « Date » seule ne désigne la date d'émission que si elle ne qualifie pas autre chose (livraison, échéance, commande…).
const GENERIC_DATE = String.raw`date(?!\s+(?:de\s+(?:la\s+|l['’ ]\s*)?|d['’ ]\s*|du\s+)?(?:livraison|[ée]ch[ée]ance|commande|paiement|r[èe]glement|prestation|intervention|ex[ée]cution|r[ée]alisation|[ée]v[éèe]nement|d[ée]part|arriv[ée]e|devis|validit[ée]|d[ée]but|fin|limite))`
// « n° », « no », « n. », « numéro », « # » ; « no » et « n » seuls ne valent que suivis d'un numéro (pas « avoir noté », « facture non réglée »).
const NUM = String.raw`(?:n[°º]|no?\.?(?=\s*:?\s*\S*\d)|num[ée]ro|#)`

/** Heuristiques sur le texte d'une facture française ; tolérantes, jamais bloquantes. */
export function parseInvoiceText(raw: string): Omit<ExtractedDocument, "issuerName" | "issuerSiret" | "method" | "note"> & { warnings: string[] } {
  const text = raw.replace(/\r/g, "")
  // « Sous-total HT » (avant remise) ne doit jamais être lu comme le « Total HT » (après remise).
  const amountsText = text.replace(/sous[-\s]?total/gi, "SOUSTOTAL")
  const warnings: string[] = []
  // Nature : un titre explicite (« facture d'avoir », « note de crédit ») fait foi. Sinon « Avoir n° … » ne désigne un avoir
  // que s'il précède « Facture n° … » : une facture qui DÉDUIT un avoir (« Avoir n° AV-2 déduit ») reste une facture.
  // Titre explicite : mention « facture d'avoir » / « note de crédit », ou une ligne qui ne contient QUE « Avoir » et son numéro
  // (« AVOIR N° AV-3 » en titre fait foi même si « Facture n° F-12 » le précède ; « Avoir n° AV-2 déduit » n'est pas un titre).
  const explicitCredit = /\b(facture d['’ ]avoir|note de cr[ée]dit|credit note)\b/i.test(text)
    || new RegExp(String.raw`^[ \t]*avoir(?:[ \t]*${NUM}[ \t]*:?[ \t]*[A-Z0-9][A-Z0-9/_.-]*)?[ \t]*$`, "im").test(text)
  const creditAt = new RegExp(String.raw`\bavoir\s*${NUM}|^[ \t]*avoir\b`, "im").exec(text)?.index ?? -1
  const invoiceAt = new RegExp(String.raw`\bfacture\s*${NUM}`, "i").exec(text)?.index ?? -1
  const isCredit = explicitCredit || (creditAt >= 0 && (invoiceAt < 0 || creditAt < invoiceAt))
  if (!isCredit && creditAt >= 0) warnings.push("Facture mentionnant un avoir : vérifiez le type de pièce.")
  // Un numéro contient au moins un chiffre : « Numéro um… » (mot voisin capté) n'est jamais retenu.
  const withDigit = (m: RegExpExecArray | null) => (m && /\d/.test(m[1]) ? m : null)
  const numberMatch =
    withDigit(/(?:facture|avoir|invoice|credit note)\s*(?:d['’ ]avoir\s*)?(?:n[°ºo.]?|num[ée]ro|#)\s*:?\s*([A-Z0-9][A-Z0-9/_.-]{1,40})/i.exec(text)) ??
    withDigit(/(?:n[°º]|num[ée]ro)\s*(?:de\s+(?:facture|pi[èe]ce))?\s*:?\s*([A-Z0-9][A-Z0-9/_.-]{2,40})/i.exec(text))
  const credited = isCredit ? /(?:sur|de)\s+la\s+facture\s*(?:n[°ºo.]?|num[ée]ro)?\s*:?\s*([A-Z0-9][A-Z0-9/_.-]{2,40})/i.exec(text) : null
  // TTC : libellés explicites d'abord. « Montant total » n'est essayé qu'à défaut, et jamais s'il qualifie autre chose
  // (« Montant total net HT », « Montant total de la TVA », « Montant total de la remise »).
  const ttcRead = firstAmount(amountsText, "total\\s+t\\.?t\\.?c\\.?|montant\\s+t\\.?t\\.?c\\.?|net\\s+[àa]\\s+payer|total\\s+[àa]\\s+payer")
    ?? firstAmount(amountsText, "montant\\s+total(?!\\s*(?:net|brut|h\\.?t|hors|t\\.?v\\.?a|remise|de\\b|des\\b|du\\b|d['’]))")
  const read = completeAmounts({
    ht: firstAmount(amountsText, "total\\s+(?:net\\s+)?h\\.?t\\.?|montant\\s+h\\.?t\\.?|total\\s+hors\\s+taxes?"),
    vat: firstAmount(amountsText, "total\\s+t\\.?v\\.?a\\.?|montant\\s+t\\.?v\\.?a\\.?|t\\.?v\\.?a\\.?\\s*(?:\\(?\\d{1,2}(?:[.,]\\d)?\\s*%\\)?)?"),
    ttc: ttcRead,
  })
  // Le TTC n'a pas été LU : il est calculé (HT + TVA). Montants cohérents par construction, donc à vérifier explicitement.
  if (ttcRead === null && read.ttc !== null) warnings.push("Total TTC non lu dans le PDF : calculé (HT + TVA), à vérifier.")
  // Facture avec remise dont le HT lu reste le montant avant remise : HT net = TTC − TVA (les montants imprimés font foi).
  const amounts = read.ht !== null && read.vat !== null && read.ttc !== null && read.ht + read.vat !== read.ttc && read.ttc > read.vat && /remise/i.test(text)
    ? { ...read, ht: read.ttc - read.vat } : read
  return {
    kind: isCredit ? "CREDIT_NOTE" : numberMatch || amounts.ttc !== null ? "INVOICE" : null,
    number: numberMatch ? numberMatch[1].replace(/[.,;:]+$/, "").slice(0, 64) : null,
    issueDate: firstDate(text, ["date\\s+d['’ ][ée]mission|date\\s+de\\s+(?:la\\s+)?facture|date\\s+de\\s+facturation|[ée]mise?\\s+le", GENERIC_DATE]),
    dueDate: firstDate(text, ["date\\s+d['’ ][ée]ch[ée]ance|[ée]ch[ée]ance|date\\s+limite\\s+de\\s+paiement|[àa]\\s+r[ée]gler\\s+avant\\s+le"]),
    htCents: amounts.ht, vatCents: amounts.vat, ttcCents: amounts.ttc,
    creditedNumber: credited ? credited[1].replace(/[.,;:]+$/, "").slice(0, 64) : null, text, warnings,
  }
}

const EMPTY = (note: string | null, method: ExtractedDocument["method"] = "NONE", text = ""): ExtractedDocument => ({
  kind: null, number: null, issueDate: null, dueDate: null, htCents: null, vatCents: null, ttcCents: null, issuerName: null, issuerSiret: null, creditedNumber: null, text, method, note,
})

export interface OwnCompany { name: string; siret: string | null }

/** L'émetteur lu est-il la société elle-même ? SIRET identique, sinon nom concordant. Indéterminé ⇒ null. */
export function issuerIsOwnCompany(issuerName: string | null, issuerSiret: string | null, own: OwnCompany): boolean | null {
  const ownSiret = (own.siret ?? "").replace(/\s/g, "")
  if (issuerSiret && ownSiret) return issuerSiret === ownSiret
  if (!issuerName) return null
  const a = nameKey(issuerName), b = nameKey(own.name)
  if (!a || !b) return null
  return a === b || a.includes(b) || b.includes(a)
}

function fromOcr(o: OcrExtraction, own: OwnCompany): ExtractedDocument {
  const mine = issuerIsOwnCompany(o.supplier, o.siret, own)
  return {
    kind: mine === false ? "SUPPLIER" : "INVOICE", number: o.invoiceNumber, issueDate: o.date, dueDate: null,
    htCents: o.totalHTCents, vatCents: o.vatCents, ttcCents: o.totalTTCCents, issuerName: o.supplier, issuerSiret: o.siret, creditedNumber: null,
    text: "", method: "OCR",
    note: mine === null ? "Émetteur non identifié par la lecture automatique : vérifiez qu'il s'agit bien d'une facture émise par votre société." : "Lecture automatique d'un document scanné : client à choisir, champs à vérifier.",
  }
}

/** Extraction d'une pièce. Ne lève jamais : un échec devient une ligne à compléter à la main, avec sa raison. */
export async function extractDocument(file: { data: Buffer; mime: string }, own: OwnCompany, opts: { aiDenied?: string | null } = {}): Promise<ExtractedDocument> {
  if (file.mime === "application/pdf") {
    const layer = await extractPdfTextLayer(file.data, { maxChars: 20_000, timeoutMs: 5_000 })
    if ((layer.status === "PDF_TEXT_EXTRACTED" || layer.status === "PDF_TEXT_TRUNCATED") && layer.text.replace(/\s/g, "").length >= 40) {
      const { warnings, ...parsed } = parseInvoiceText(layer.text)
      const incomplete = !parsed.number || !parsed.issueDate || parsed.ttcCents === null
      const notes = [...(incomplete ? ["Lecture partielle du PDF : complétez les champs manquants."] : []), ...warnings]
      return { ...parsed, issuerName: null, issuerSiret: null, method: "TEXT", note: notes.length ? notes.join(" ") : null }
    }
  }
  // Lecture automatique refusée (accord de l'utilisateur absent ou IA coupée par la société) : saisie manuelle, avec la raison.
  // (si la lecture automatique est coupée de toute façon, c'est ce message-là qui s'affiche).
  const provider = getOcrProvider()
  if (opts.aiDenied && provider.name !== "disabled") return EMPTY(`Document scanné : ${opts.aiDenied}`)
  try {
    return fromOcr(await provider.extract(file), own)
  } catch (e) {
    if (e instanceof OcrError) {
      return EMPTY(e.code === "OCR_DISABLED" ? "Document scanné : la lecture automatique (OCR) est désactivée, saisissez les champs." : "Lecture automatique indisponible pour ce document : saisissez les champs.")
    }
    throw e
  }
}
