/**
 * Minimisation des documents envoyés à l'IA (AITD §5) : texte extrait et masqué au lieu du PDF, repli sur le PDF
 * scanné, pages utiles des factures, métadonnées des photos retirées ; tout derrière AI_DOCUMENT_MINIMIZATION_ENABLED.
 * Aucun appel à l'API : seuls les contenus préparés pour l'envoi sont vérifiés.
 */
process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test"

import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import sharp from "sharp"
import { PDFDocument, StandardFonts } from "pdf-lib"
import {
  MIN_PDF_TEXT_CHARS,
  ImageMetadataError,
  isAiDocumentMinimizationEnabled,
  isUsablePdfText,
  limitPdfPages,
  pdfLayoutText,
  pdfTextForAi,
  selectUsefulPages,
  stripImageMetadata,
} from "@/lib/ai/document-minimization"
import { REDACTION_TOKENS, isValidIbanChecksum } from "@/lib/ai/redact"
import { OCR_HEADER_MAX_PAGES, OCR_LINES_MAX_PAGES, OcrError, buildSupplierOcrContent } from "@/lib/accounting/c5/ocr-provider"
import { buildBankStatementBlock } from "@/lib/accounting/c5/bank-pdf"
import { buildImportMedia } from "@/lib/vehicules/import-extraction"
import { readAttachmentsForExtraction } from "@/lib/acquisition/extraction/attachment-reading"
import { buildMinimalEmptyPdf, buildMinimalTextPdf } from "@/lib/acquisition/extraction/pdf-text-extract"

const ON = { AI_DOCUMENT_MINIMIZATION_ENABLED: "true" }
const OFF = {}
const IBAN = "FR14 2004 1010 0505 0001 3M02 606"

/** Facture à couche texte : en-tête, coordonnées, tableau d'articles, totaux en colonnes séparées. */
async function invoicePdf(pages = 1, opts: { title?: string } = {}): Promise<Buffer> {
  const doc = await PDFDocument.create()
  if (opts.title) { doc.setTitle(opts.title); doc.setAuthor("AuteurSecret") }
  const font = await doc.embedFont(StandardFonts.Helvetica)
  for (let p = 1; p <= pages; p++) {
    const page = doc.addPage([595, 842])
    const t = (s: string, x: number, y: number) => page.drawText(s, { x, y, size: 10, font })
    t(`Quincaillerie Dupont SARL - page ${p}`, 50, 800)
    t("SIRET 73282932000074 - 12 rue des Lilas 69003 Lyon", 50, 785)
    t("Contact : compta@dupont-quincaillerie.fr - Tel 04 78 12 34 56", 50, 770)
    t(`IBAN ${IBAN} BIC AGRIFRPP882`, 50, 755)
    t("Facture n° F-2026-118 du 02/12/2026", 50, 730)
    t("Reference", 50, 700); t("Designation", 150, 700); t("Quantite", 350, 700); t("Total HT", 450, 700)
    for (let i = 0; i < 6; i++) { t(`REF-${p}${i}`, 50, 680 - i * 15); t(`Vis inox lot ${p}-${i}`, 150, 680 - i * 15); t("10", 350, 680 - i * 15); t("12,00", 450, 680 - i * 15) }
    t("Total HT", 350, 560); t("72,00", 450, 560)
    t("TVA 20 %", 350, 545); t("14,40", 450, 545)
    t("Total TTC", 350, 530); t("86,40", 450, 530)
  }
  return Buffer.from(await doc.save())
}

/** PDF sans texte (pages blanches) : un scan pour le lecteur. */
async function scannedPdf(pages: number): Promise<Buffer> {
  const doc = await PDFDocument.create()
  for (let p = 0; p < pages; p++) doc.addPage([595, 842])
  return Buffer.from(await doc.save())
}

async function pageCount(buf: Buffer): Promise<number> {
  return (await PDFDocument.load(new Uint8Array(buf))).getPageCount()
}

async function jpegWithExif(): Promise<Buffer> {
  return sharp({ create: { width: 32, height: 16, channels: 3, background: { r: 200, g: 120, b: 40 } } })
    .jpeg()
    .withMetadata({ orientation: 6, exif: { IFD0: { Make: "AppareilTest", Model: "ModeleSecret", Copyright: "Position 45.1234N" } } })
    .toBuffer()
}
async function pngWithExif(): Promise<Buffer> {
  return sharp({ create: { width: 8, height: 8, channels: 3, background: "#123456" } }).withMetadata({ exif: { IFD0: { Make: "AppareilTest" } } }).png().toBuffer()
}
const noExif = async (buf: Buffer) => {
  assert.doesNotMatch(buf.toString("latin1"), /AppareilTest|ModeleSecret|45\.1234N/)
  assert.equal((await sharp(buf).metadata()).exif, undefined)
}

describe("interrupteur AI_DOCUMENT_MINIMIZATION_ENABLED", () => {
  it("actif seulement si exactement « true », éteint par défaut", () => {
    assert.equal(isAiDocumentMinimizationEnabled({}), false)
    for (const v of ["TRUE", "1", "yes", " true", "true ", ""]) assert.equal(isAiDocumentMinimizationEnabled({ AI_DOCUMENT_MINIMIZATION_ENABLED: v }), false, v)
    assert.equal(isAiDocumentMinimizationEnabled(ON), true)
  })
})

describe("pages utiles", () => {
  it("premières pages + dernière, document court gardé entier", () => {
    assert.deepEqual(selectUsefulPages(2, 3), [1, 2])
    assert.deepEqual(selectUsefulPages(3, 3), [1, 2, 3])
    assert.deepEqual(selectUsefulPages(7, 3), [1, 2, 7])
    assert.deepEqual(selectUsefulPages(25, 10), [1, 2, 3, 4, 5, 6, 7, 8, 9, 25])
    assert.deepEqual(selectUsefulPages(5, 1), [5])
    assert.deepEqual(selectUsefulPages(0, 3), [])
  })

  it("plafonds documentés : en-tête 3 pages, lignes d'achat 10 pages", () => {
    assert.equal(OCR_HEADER_MAX_PAGES, 3)
    assert.equal(OCR_LINES_MAX_PAGES, 10)
  })

  it("PDF trop long : nouveau fichier avec les pages utiles, sans les métadonnées d'origine", async () => {
    const src = await invoicePdf(15, { title: "TitreSecret" })
    assert.equal((await PDFDocument.load(new Uint8Array(src))).getTitle(), "TitreSecret")
    const r = await limitPdfPages(src, 10)
    assert.equal(r.trimmed, true)
    assert.equal(r.pageCount, 15)
    assert.deepEqual(r.keptPages, [1, 2, 3, 4, 5, 6, 7, 8, 9, 15])
    assert.equal(await pageCount(r.data), 10)
    const text = await pdfLayoutText(r.data, { maxPages: 99, maxChars: 1_000_000 })
    assert.match(text!, /page 9\b/)
    assert.match(text!, /page 15\b/)
    assert.doesNotMatch(text!, /page 10\b/)
    const meta = await PDFDocument.load(new Uint8Array(r.data))
    assert.notEqual(meta.getTitle(), "TitreSecret")
    assert.notEqual(meta.getAuthor(), "AuteurSecret")
  })

  it("PDF assez court ou illisible : renvoyé tel quel", async () => {
    const short = await invoicePdf(2)
    const r = await limitPdfPages(short, 3)
    assert.equal(r.trimmed, false)
    assert.equal(r.data, short)
    const broken = Buffer.from("%PDF-1.4 n'importe quoi")
    const b = await limitPdfPages(broken, 3)
    assert.equal(b.trimmed, false)
    assert.equal(b.data, broken)
    assert.equal(b.pageCount, null)
  })
})

describe("texte extrait d'un PDF", () => {
  it("mise en page reconstituée : une ligne par ligne, cellules séparées par « | »", async () => {
    const text = await pdfLayoutText(await invoicePdf(1), { maxPages: 3, maxChars: 30_000 })
    assert.ok(text)
    assert.match(text, /--- Page 1 sur 1 ---/)
    assert.match(text, /Total HT \| 72,00/)
    assert.match(text, /TVA 20 % \| 14,40/)
    assert.match(text, /Total TTC \| 86,40/)
    assert.match(text, /REF-10 \| Vis inox lot 1-0 \| 10 \| 12,00/)
  })

  it("seules les pages utiles sont lues", async () => {
    const text = await pdfLayoutText(await invoicePdf(6), { maxPages: 3, maxChars: 1_000_000 })
    assert.match(text!, /--- Page 1 sur 6 ---[\s\S]*--- Page 2 sur 6 ---[\s\S]*--- Page 6 sur 6 ---/)
    assert.doesNotMatch(text!, /--- Page [345] sur 6/)
  })

  it("plafond de caractères respecté", async () => {
    const text = await pdfLayoutText(await invoicePdf(3), { maxPages: 3, maxChars: 300 })
    assert.equal(text!.length, 300)
  })

  it("masquage : IBAN, BIC, e-mail, téléphone masqués ; SIRET, adresse et montants gardés", async () => {
    assert.equal(isValidIbanChecksum(IBAN.replace(/ /g, "")), true)
    const text = await pdfTextForAi(await invoicePdf(1), { maxPages: 3, maxChars: 30_000 })
    assert.ok(text)
    assert.doesNotMatch(text, /2004 1010|AGRIFRPP882|compta@dupont|04 78 12 34 56/)
    for (const token of [REDACTION_TOKENS.iban, REDACTION_TOKENS.bic, REDACTION_TOKENS.email, REDACTION_TOKENS.phone]) assert.ok(text.includes(token), token)
    assert.match(text, /73282932000074/)
    assert.match(text, /12 rue des Lilas 69003 Lyon/)
    assert.match(text, /86,40/)
  })

  it("masquage réglable : une catégorie demandée par la fonction est gardée", async () => {
    const text = await pdfTextForAi(await invoicePdf(1), { maxPages: 3, maxChars: 30_000, keep: ["phone"] })
    assert.match(text!, /04 78 12 34 56/)
    assert.ok(text!.includes(REDACTION_TOKENS.email))
  })

  it("repli scanné : PDF sans texte, texte trop court ou fichier illisible ⇒ null", async () => {
    assert.equal(await pdfLayoutText(buildMinimalEmptyPdf(), { maxPages: 3, maxChars: 30_000 }), null)
    assert.equal(await pdfLayoutText(await scannedPdf(4), { maxPages: 3, maxChars: 30_000 }), null)
    assert.equal(await pdfLayoutText(buildMinimalTextPdf("Facture 12,00"), { maxPages: 3, maxChars: 30_000 }), null)
    assert.equal(await pdfLayoutText(Buffer.from("pas un pdf"), { maxPages: 3, maxChars: 30_000 }), null)
  })

  it("texte illisible (police sans table de caractères) refusé", () => {
    assert.equal(isUsablePdfText("a".repeat(MIN_PDF_TEXT_CHARS)), true)
    assert.equal(isUsablePdfText("a".repeat(MIN_PDF_TEXT_CHARS - 1)), false)
    assert.equal(isUsablePdfText("\u0001\u0002\u0003".repeat(100)), false)
  })
})

describe("photos : métadonnées retirées", () => {
  it("JPEG : plus d'EXIF, orientation appliquée ; PNG gardé en PNG", async () => {
    const out = await stripImageMetadata(await jpegWithExif(), "image/jpeg")
    await noExif(out)
    const meta = await sharp(out).metadata()
    assert.equal(meta.format, "jpeg")
    assert.equal(meta.width, 16)
    const png = await stripImageMetadata(await pngWithExif(), "image/png")
    await noExif(png)
    assert.equal((await sharp(png).metadata()).format, "png")
  })

  it("image illisible : erreur, jamais l'original", async () => {
    await assert.rejects(() => stripImageMetadata(Buffer.from("/9j/" + "A".repeat(200), "latin1"), "image/jpeg"), ImageMetadataError)
  })
})

describe("factures fournisseurs, factures importées, lignes d'achat (ocr-provider)", () => {
  const decode = (b: { type: string; source?: { data: string } }) => Buffer.from(b.source!.data, "base64")

  it("interrupteur éteint : le fichier part tel quel (PDF comme photo)", async () => {
    const pdf = await invoicePdf(8)
    const r = await buildSupplierOcrContent({ data: pdf, mime: "application/pdf" }, undefined, OFF)
    assert.equal(r.mode, "original")
    assert.equal(r.blocks[0].type, "document")
    assert.ok(decode(r.blocks[0] as never).equals(pdf))
    const jpg = await jpegWithExif()
    const i = await buildSupplierOcrContent({ data: jpg, mime: "image/jpeg" }, undefined, OFF)
    assert.ok(decode(i.blocks[0] as never).equals(jpg))
  })

  it("en-tête seul, PDF à couche texte : texte masqué des pages utiles, aucun PDF envoyé", async () => {
    const r = await buildSupplierOcrContent({ data: await invoicePdf(6), mime: "application/pdf" }, undefined, ON)
    assert.equal(r.mode, "text")
    assert.equal(r.blocks.length, 1)
    assert.equal(r.blocks[0].type, "text")
    const text = (r.blocks[0] as { text: string }).text
    assert.doesNotMatch(text, /2004 1010|compta@dupont|04 78 12 34 56/)
    assert.match(text, /73282932000074/)
    assert.match(text, /Total TTC \| 86,40/)
    assert.match(text, /--- Page 6 sur 6 ---/)
    assert.doesNotMatch(text, /--- Page 3 sur 6/)
  })

  it("en-tête seul, PDF scanné : repli sur le PDF, réduit à 3 pages", async () => {
    const r = await buildSupplierOcrContent({ data: await scannedPdf(7), mime: "application/pdf" }, undefined, ON)
    assert.equal(r.mode, "pdf-pages")
    assert.equal(await pageCount(decode(r.blocks[0] as never)), 3)
    const short = await scannedPdf(2)
    const s = await buildSupplierOcrContent({ data: short, mime: "application/pdf" }, undefined, ON)
    assert.equal(s.mode, "pdf")
    assert.ok(decode(s.blocks[0] as never).equals(short))
  })

  it("lignes d'achat : le PDF est gardé (tableau), réduit à 10 pages même avec du texte", async () => {
    const r = await buildSupplierOcrContent({ data: await invoicePdf(12), mime: "application/pdf" }, { extraPrompt: "lignes" }, ON)
    assert.equal(r.mode, "pdf-pages")
    assert.equal(r.blocks[0].type, "document")
    assert.equal(await pageCount(decode(r.blocks[0] as never)), 10)
    const four = await invoicePdf(4)
    const f = await buildSupplierOcrContent({ data: four, mime: "application/pdf" }, { extraPrompt: "lignes" }, ON)
    assert.equal(f.mode, "pdf")
    assert.ok(decode(f.blocks[0] as never).equals(four))
  })

  it("photo : métadonnées retirées ; photo illisible refusée", async () => {
    const r = await buildSupplierOcrContent({ data: await jpegWithExif(), mime: "image/jpeg" }, undefined, ON)
    assert.equal(r.mode, "image-stripped")
    assert.equal(r.blocks[0].type, "image")
    await noExif(decode(r.blocks[0] as never))
    await assert.rejects(() => buildSupplierOcrContent({ data: Buffer.from([0xff, 0xd8, 0xff, 0, 1, 2]), mime: "image/jpeg" }, undefined, ON), (e) => e instanceof OcrError && e.code === "OCR_IMAGE_UNREADABLE")
  })

  it("le fournisseur réel envoie le contenu préparé, sans appel en test", () => {
    const src = readFileSync("src/lib/accounting/c5/ocr-provider.ts", "utf8")
    assert.match(src, /const \{ blocks, mode \} = await buildSupplierOcrContent\(file, opts\)/)
    assert.match(src, /content: \[\.\.\.blocks, \{ type: "text", text: prompt \}\]/)
  })
})

describe("relevés bancaires scannés (bank-pdf)", () => {
  it("PDF toujours entier et tel quel (signe des montants lié aux colonnes)", async () => {
    const pdf = await invoicePdf(5)
    for (const env of [ON, OFF]) {
      const b = await buildBankStatementBlock({ data: pdf, mime: "application/pdf" }, env)
      assert.equal(b.type, "document")
      assert.ok(Buffer.from(b.source.data, "base64").equals(pdf))
    }
  })

  it("photo : métadonnées retirées si l'interrupteur est allumé, sinon inchangée", async () => {
    const jpg = await jpegWithExif()
    const off = await buildBankStatementBlock({ data: jpg, mime: "image/jpeg" }, OFF)
    assert.ok(Buffer.from(off.source.data, "base64").equals(jpg))
    const on = await buildBankStatementBlock({ data: jpg, mime: "image/jpeg" }, ON)
    assert.equal(on.type, "image")
    await noExif(Buffer.from(on.source.data, "base64"))
  })

  it("le lecteur réel utilise le bloc préparé", () => {
    assert.match(readFileSync("src/lib/accounting/c5/bank-pdf.ts", "utf8"), /const block = await buildBankStatementBlock\(file\)/)
  })
})

describe("import d'adresses des véhicules", () => {
  it("éteint : le PDF part tel quel ; allumé : texte masqué à la place du PDF", async () => {
    const pdf = await invoicePdf(2)
    const off = await buildImportMedia(pdf, "application/pdf", OFF)
    assert.equal(off.type, "document")
    const on = await buildImportMedia(pdf, "application/pdf", ON)
    assert.equal(on.type, "text")
    const text = (on as { text: string }).text
    assert.match(text, /12 rue des Lilas 69003 Lyon/)
    assert.match(text, /--- Page 2 sur 2 ---/)
    assert.doesNotMatch(text, /compta@dupont|04 78 12 34 56|2004 1010/)
  })

  it("allumé : PDF scanné ⇒ PDF ; photo ⇒ sans métadonnées", async () => {
    const scan = await scannedPdf(2)
    const s = await buildImportMedia(scan, "application/pdf", ON)
    assert.equal(s.type, "document")
    const img = await buildImportMedia(await jpegWithExif(), "image/jpeg", ON)
    assert.equal(img.type, "image")
    await noExif(Buffer.from((img as { source: { data: string } }).source.data, "base64"))
  })

  it("l'extraction réelle utilise le contenu préparé", () => {
    assert.match(readFileSync("src/lib/vehicules/import-extraction.ts", "utf8"), /const media=await buildImportMedia\(bytes,mime\)/)
  })
})

describe("pièces jointes des demandes clients (lecture visuelle)", () => {
  const jpgAttachment = (bytes: Buffer) => ({ filename: "photo.jpg", mimeType: "image/jpeg", category: "PHOTO", sizeBytes: bytes.byteLength, status: "STORED", bytes })

  it("allumé : la photo envoyée n'a plus de métadonnées ; éteint : inchangée", async () => {
    const jpg = await jpegWithExif()
    const on = await readAttachmentsForExtraction([jpgAttachment(jpg)], { vision: { enabled: true }, stripImageMetadata: true })
    assert.equal(on.visuals.length, 1)
    await noExif(Buffer.from(on.visuals[0].base64, "base64"))
    assert.equal(on.visuals[0].byteLength, Buffer.from(on.visuals[0].base64, "base64").byteLength)
    const off = await readAttachmentsForExtraction([jpgAttachment(jpg)], { vision: { enabled: true }, stripImageMetadata: false })
    assert.ok(Buffer.from(off.visuals[0].base64, "base64").equals(jpg))
  })

  it("allumé : photo illisible écartée (jamais l'original)", async () => {
    const bad = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 2, 3])
    const r = await readAttachmentsForExtraction([jpgAttachment(bad)], { vision: { enabled: true }, stripImageMetadata: true })
    assert.equal(r.visuals.length, 0)
    assert.equal(r.outcomes[0].outcome, "FAILED")
    assert.equal(r.outcomes[0].reason, "IMAGE_UNREADABLE")
  })
})
