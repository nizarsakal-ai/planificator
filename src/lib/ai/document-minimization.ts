/**
 * Minimisation des documents (PDF, images) envoyés à l'IA (AITD, section 5, point « pages utiles et masquage des
 * documents »). Derrière l'interrupteur `AI_DOCUMENT_MINIMIZATION_ENABLED` (actif seulement si exactement « true ») :
 * éteint, chaque fonction envoie le document comme avant, pour pouvoir comparer.
 *
 * Trois outils, choisis fonction par fonction au point d'appel :
 * - texte reconstitué d'un PDF à couche texte (lignes et colonnes, comme la lecture exacte des relevés), masqué par
 *   `redactForAi`, envoyé À LA PLACE du PDF ; repli sur le PDF si le texte est vide, trop court ou illisible (scanné) ;
 * - PDF réduit aux pages utiles (premières pages + dernière page, où figurent les totaux) ;
 * - image ré-encodée sans métadonnées (EXIF : position GPS, date, appareil).
 *
 * Aucune fonction ici n'appelle l'IA. Les bibliothèques (unpdf, pdf-lib, sharp) sont chargées à la demande.
 */
import { redactForAi, type AiRedactionCategory } from "@/lib/ai/redact"
import { groupPdfItems } from "@/lib/accounting/c5/bank-pdf"
import { withPdfDocument } from "@/lib/acquisition/extraction/pdf-text-extract"

export { isAiDocumentMinimizationEnabled } from "@/lib/ai/document-minimization-flag"

// ─── Pages utiles ────────────────────────────────────────────────────────────

/**
 * Pages gardées (numérotées à partir de 1) : les `maxPages - 1` premières et la dernière (totaux, mentions de fin).
 * Document assez court : toutes les pages.
 */
export function selectUsefulPages(pageCount: number, maxPages: number): number[] {
  const n = Math.max(0, Math.floor(pageCount))
  const max = Math.max(1, Math.floor(maxPages))
  if (n <= max) return Array.from({ length: n }, (_, i) => i + 1)
  return [...Array.from({ length: max - 1 }, (_, i) => i + 1), n]
}

export interface LimitedPdf { data: Buffer; pageCount: number | null; keptPages: number[] | null; trimmed: boolean }

/**
 * PDF réduit aux pages utiles (nouveau fichier : les métadonnées du document d'origine ne sont pas recopiées).
 * PDF déjà assez court, chiffré ou illisible par pdf-lib : renvoyé tel quel (comportement d'avant).
 */
export async function limitPdfPages(buf: Buffer, maxPages: number): Promise<LimitedPdf> {
  try {
    const { PDFDocument } = await import("pdf-lib")
    const src = await PDFDocument.load(new Uint8Array(buf), { updateMetadata: false })
    const pageCount = src.getPageCount()
    const keep = selectUsefulPages(pageCount, maxPages)
    if (keep.length >= pageCount) return { data: buf, pageCount, keptPages: keep, trimmed: false }
    const out = await PDFDocument.create({ updateMetadata: false })
    const pages = await out.copyPages(src, keep.map((p) => p - 1))
    for (const p of pages) out.addPage(p)
    return { data: Buffer.from(await out.save()), pageCount, keptPages: keep, trimmed: true }
  } catch {
    return { data: buf, pageCount: null, keptPages: null, trimmed: false }
  }
}

// ─── Texte d'un PDF ──────────────────────────────────────────────────────────

/** En dessous (caractères hors espaces), le PDF est considéré comme scanné : repli sur l'envoi du PDF. */
export const MIN_PDF_TEXT_CHARS = 200
/** Part minimale de caractères ordinaires (lettres, chiffres, ponctuation) : sinon police sans table de caractères. */
const MIN_READABLE_RATIO = 0.85

/** Le texte extrait est-il exploitable (assez long, pas des glyphes illisibles) ? */
export function isUsablePdfText(text: string): boolean {
  const compact = text.replace(/\s/g, "")
  if (compact.length < MIN_PDF_TEXT_CHARS) return false
  const readable = compact.match(/[\p{L}\p{N}\p{P}\p{Sc}\p{Sm}°%|]/gu)?.length ?? 0
  return readable / compact.length >= MIN_READABLE_RATIO
}

/**
 * Texte d'un PDF, page par page, avec la mise en page reconstituée : une ligne du document = une ligne de texte,
 * cellules séparées par « | » (même regroupement que la lecture exacte des relevés bancaires). Pages choisies par
 * `selectUsefulPages` ; `null` si le PDF est illisible, trop lent à lire ou sans couche texte exploitable.
 */
export async function pdfLayoutText(buf: Buffer, opts: { maxPages: number; maxChars: number; timeoutMs?: number }): Promise<string | null> {
  if (buf.length < 5 || buf.subarray(0, 5).toString("latin1") !== "%PDF-") return null
  try {
    const text = await withPdfDocument<string | null>(buf, opts.timeoutMs ?? 5_000, async (pdf) => {
      const parts: string[] = []
      for (const p of selectUsefulPages(pdf.numPages, opts.maxPages)) {
        const page = await pdf.getPage(p)
        const content = await page.getTextContent()
        const items: { x: number; y: number; w: number; h: number; str: string }[] = []
        for (const it of content.items as { str?: string; transform?: number[]; width?: number; height?: number }[]) {
          if (typeof it.str !== "string" || it.str.trim() === "" || !it.transform) continue
          items.push({ x: it.transform[4], y: it.transform[5], w: it.width ?? 0, h: it.height || Math.abs(it.transform[3]) || 8, str: it.str })
        }
        const lines = groupPdfItems(items, p).map((l) => l.cells.map((c) => c.text).join(" | "))
        parts.push(`--- Page ${p} sur ${pdf.numPages} ---\n${lines.join("\n")}`)
      }
      return parts.join("\n\n")
    }, null)
    if (!text || !isUsablePdfText(text)) return null
    return text.length > opts.maxChars ? text.slice(0, opts.maxChars) : text
  } catch {
    return null
  }
}

/**
 * Texte masqué prêt à envoyer à la place du PDF, ou `null` (repli : envoyer le PDF). `keep` : catégories que la
 * fonction doit lire (ex. le téléphone du contact) ; tout le reste est masqué.
 */
export async function pdfTextForAi(buf: Buffer, opts: { maxPages: number; maxChars: number; keep?: readonly AiRedactionCategory[]; timeoutMs?: number }): Promise<string | null> {
  const text = await pdfLayoutText(buf, opts)
  return text === null ? null : redactForAi(text, { keep: opts.keep ?? [] })
}

// ─── Images ──────────────────────────────────────────────────────────────────
// Fichier séparé (sans unpdf ni pdf-lib) pour que l'assistant n'embarque pas les lecteurs PDF.
export { ImageMetadataError, stripImageMetadata, type MinimizableImageType } from "@/lib/ai/image-metadata"
