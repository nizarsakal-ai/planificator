// Import de relevés bancaires « tous formats » : chaque fichier (PDF, photo, Excel, OFX/QFX, QIF, CAMT.053, MT940, tableau HTML,
// CSV/TSV) est ramené à un CSV canonique « ; », puis suit STRICTEMENT le circuit CSV existant (aperçu, mapping, empreintes,
// doublons, collisions). Aucune règle d'identité n'est dupliquée ici : ce module ne fait que lire et normaliser.
import { createHash } from "node:crypto"
import { MAX_BANK_BYTES, MAX_BANK_ROWS, parseBankAmount } from "@/lib/accounting/c5/bank-import"
import { sniffMime } from "@/lib/accounting/c5/ocr-provider"
import { parseStatementLines, readPdfLines } from "@/lib/accounting/c5/bank-pdf"

export type BankFileKind = "csv" | "pdf" | "image" | "xlsx" | "xls" | "ofx" | "qif" | "camt" | "mt940" | "html"
export interface BankTable { header: string[]; rows: string[][] }
export interface ConvertedBankFile {
  kind: BankFileKind
  /** CSV canonique (séparateur « ; ») transmis au circuit d'import existant. */
  text: string
  /** Empreinte du fichier d'origine (formats convertis) : un même PDF réimporté est reconnu même si sa lecture varie. */
  sourceSha256: string | null
  /** Lecture par reconnaissance (PDF, photo) : les totaux doivent être vérifiés par l'utilisateur avant import. */
  verify: boolean
  note: string | null
}
/** Lecture automatique d'un PDF scanné ou d'une photo (service externe, facultatif). */
export type BankAiReader = (file: { data: Buffer; mime: string }) => Promise<BankTable>

export class BankFileError extends Error {}
export const MAX_BANK_FILE_BYTES = 10 * 1024 * 1024
const STD_HEADER = ["Date", "Libellé", "Montant", "Référence"]

export function decodeBankText(buf: Buffer): string {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder("utf-16le").decode(buf.subarray(2))
  try { return new TextDecoder("utf-8", { fatal: true }).decode(buf).replace(/^﻿/, "") } catch { return new TextDecoder("windows-1252").decode(buf) }
}

export function detectBankFileKind(buf: Buffer): BankFileKind {
  const mime = sniffMime(buf)
  if (mime === "application/pdf") return "pdf"
  if (mime) return "image"
  if (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) return "xlsx"
  if (buf.length >= 4 && buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0) return "xls"
  const head = decodeBankText(buf.subarray(0, 8192))
  if (/OFXHEADER|<OFX>/i.test(head)) return "ofx"
  if (/<(?:[\w.-]+:)?(?:BkToCstmrStmt|BkToCstmrAcctRpt|BkToCstmrDbtCdtNtfctn)\b/.test(head)) return "camt"
  if (/^!Type:/im.test(head)) return "qif"
  if (/^:20:/m.test(head) && /^:6[01][FM]?:/m.test(head)) return "mt940"
  if (/<table[\s>]/i.test(head)) return "html"
  return "csv"
}

const csvCell = (v: string) => { const s = v.replace(/[\r\n]+/g, " ").trim(); return /[;"]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
export function tableToCsv(t: BankTable): string { return [t.header, ...t.rows].map((r) => r.map(csvCell).join(";")).join("\n") }
const entities = (s: string) => s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&nbsp;|&#160;/g, " ")
const frDate = (y: string, m: string, d: string) => `${d}/${m}/${y}`

/** OFX / QFX (SGML ou XML) : une opération par bloc STMTTRN, identifiant bancaire FITID conservé. */
export function parseOfx(text: string): BankTable {
  const tag = (block: string, name: string) => { const m = new RegExp(`<${name}>([^<\\r\\n]*)`, "i").exec(block); return m ? entities(m[1]).trim() : "" }
  const rows: string[][] = []
  for (const part of text.split(/<STMTTRN>/i).slice(1)) {
    const b = part.split(/<\/STMTTRN>/i)[0]
    const dt = /^(\d{4})(\d{2})(\d{2})/.exec(tag(b, "DTPOSTED") || tag(b, "DTUSER"))
    const name = tag(b, "NAME"), memo = tag(b, "MEMO")
    rows.push([dt ? frDate(dt[1], dt[2], dt[3]) : "", [name, memo && memo !== name ? memo : ""].filter(Boolean).join(" — "), tag(b, "TRNAMT"), tag(b, "CHECKNUM") || tag(b, "REFNUM"), tag(b, "FITID")])
  }
  return { header: [...STD_HEADER, "FITID"], rows }
}

/** QIF : enregistrements terminés par « ^ » ; dates JJ/MM/AAAA, JJ/MM/AA ou MM/JJ'AA. */
export function parseQif(text: string): BankTable {
  const rows: string[][] = []
  let cur: Record<string, string> = {}
  const flush = () => {
    if (cur.D || cur.T) {
      const p = (cur.D ?? "").replace(/'/g, "/").split(/[/.\-]/).map((x) => x.trim())
      let date = cur.D ?? ""
      if (p.length === 3) {
        let [a, b] = p; const y = p[2].length <= 2 ? `20${p[2].padStart(2, "0")}` : p[2]
        // « M/J'AA » (apostrophe) est la notation américaine : mois en premier ; sinon jour en premier, sauf impossibilité.
        if ((cur.D ?? "").includes("'") ? Number(a) <= 12 : Number(b) > 12 && Number(a) <= 12) [a, b] = [b, a]
        date = frDate(y, b.padStart(2, "0"), a.padStart(2, "0"))
      }
      rows.push([date, [cur.P, cur.M && cur.M !== cur.P ? cur.M : ""].filter(Boolean).join(" — "), cur.T ?? cur.U ?? "", cur.N ?? ""])
    }
    cur = {}
  }
  for (const line of text.split(/\r?\n/)) {
    const l = line.trim()
    if (l === "" || l.startsWith("!")) continue
    if (l === "^") { flush(); continue }
    const k = l[0]; if (!(k in cur)) cur[k] = l.slice(1).trim()
  }
  flush()
  return { header: STD_HEADER, rows }
}

/** CAMT.052/053/054 (ISO 20022) : une opération par <Ntry>, sens donné par CdtDbtInd (inversé si RvslInd). */
export function parseCamt(xml: string): BankTable {
  const src = xml.replace(/<(\/?)[\w.-]+:/g, "<$1")
  const one = (b: string, name: string) => { const m = new RegExp(`<${name}(?:\\s[^>]*)?>([^<]*)</${name}>`).exec(b); return m ? entities(m[1]).trim() : "" }
  const all = (b: string, name: string) => [...b.matchAll(new RegExp(`<${name}(?:\\s[^>]*)?>([^<]*)</${name}>`, "g"))].map((m) => entities(m[1]).trim()).filter(Boolean)
  const rows: string[][] = []
  for (const part of src.split(/<Ntry>/).slice(1)) {
    const b = part.split(/<\/Ntry>/)[0]
    const dateBlock = /<BookgDt>([\s\S]*?)<\/BookgDt>/.exec(b)?.[1] ?? /<ValDt>([\s\S]*?)<\/ValDt>/.exec(b)?.[1] ?? ""
    const d = /(\d{4})-(\d{2})-(\d{2})/.exec(dateBlock)
    const debit = (one(b, "CdtDbtInd") === "DBIT") !== (one(b, "RvslInd") === "true")
    const amount = one(b, "Amt")
    const label = [...new Set([one(b, "AddtlNtryInf"), ...all(b, "Ustrd"), one(b, "Nm")].filter(Boolean))].join(" — ")
    const e2e = one(b, "EndToEndId")
    rows.push([d ? frDate(d[1], d[2], d[3]) : "", label, amount ? `${debit ? "-" : ""}${amount}` : "", one(b, "AcctSvcrRef") || (e2e && e2e !== "NOTPROVIDED" ? e2e : "")])
  }
  return { header: STD_HEADER, rows }
}

/** MT940 (SWIFT) : champ :61: (date, sens, montant) suivi du libellé :86:. */
export function parseMt940(text: string): BankTable {
  const rows: string[][] = []
  const fields = text.replace(/\r/g, "").split(/\n(?=:\d{2}[A-Z]?:)/)
  for (let i = 0; i < fields.length; i++) {
    const m = /^:61:(\d{2})(\d{2})(\d{2})(?:\d{4})?(R?[CD])[A-Z]?(\d+,\d{0,2})/.exec(fields[i])
    if (!m) continue
    const next = fields[i + 1] ?? ""
    const label = next.startsWith(":86:") ? next.slice(4).replace(/\n-?$/, "").replace(/\n/g, " ").replace(/\?\d{2}/g, " ").replace(/\s+/g, " ").trim() : ""
    const debit = m[4] === "D" || m[4] === "RC"
    rows.push([frDate(`20${m[1]}`, m[2], m[3]), label, `${debit ? "-" : ""}${m[5].replace(/,$/, ",00")}`, ""])
  }
  return { header: STD_HEADER, rows }
}

/** Tableau HTML (exports « .xls » de certaines banques) : la plus grande table, première ligne d'au moins trois cellules = en-têtes. */
export function parseHtmlTable(html: string): BankTable {
  const tables = [...html.matchAll(/<table[\s\S]*?<\/table>/gi)].map((m) => m[0])
  const rowsOf = (t: string) => [...t.matchAll(/<tr[\s\S]*?<\/tr>/gi)].map((r) => [...r[0].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((c) => entities(c[1].replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim()))
  const best = tables.map(rowsOf).sort((a, b) => b.length - a.length)[0] ?? []
  return headerFromRows(best)
}

function headerFromRows(all: string[][]): BankTable {
  const start = all.findIndex((r) => r.filter((c) => c !== "").length >= 3)
  if (start < 0) return { header: [], rows: [] }
  return { header: all[start], rows: all.slice(start + 1).filter((r) => r.some((c) => c !== "")) }
}

async function parseXlsx(buf: Buffer): Promise<BankTable> {
  const { default: ExcelJS } = await import("exceljs")
  const wb = new ExcelJS.Workbook()
  try { await wb.xlsx.load(buf as unknown as ArrayBuffer) } catch { throw new BankFileError("Classeur illisible : enregistrez-le au format Excel (.xlsx) ou CSV.") }
  const ws = [...wb.worksheets].sort((a, b) => b.actualRowCount - a.actualRowCount)[0]
  if (!ws) return { header: [], rows: [] }
  const cellText = (v: unknown): string => {
    if (v === null || v === undefined) return ""
    if (v instanceof Date) return Number.isNaN(v.getTime()) ? "" : frDate(String(v.getUTCFullYear()), String(v.getUTCMonth() + 1).padStart(2, "0"), String(v.getUTCDate()).padStart(2, "0"))
    if (typeof v === "number") return Number.isInteger(v) ? String(v) : v.toFixed(2)
    if (typeof v === "object") {
      const o = v as { result?: unknown; richText?: { text: string }[]; text?: unknown; error?: unknown }
      if (o.richText) return o.richText.map((t) => t.text).join("").trim()
      if ("result" in o) return cellText(o.result)
      if ("text" in o) return cellText(o.text)
      return ""
    }
    return String(v).trim()
  }
  const all: string[][] = []
  const width = Math.min(ws.columnCount, 60)
  ws.eachRow({ includeEmpty: false }, (row) => { if (all.length <= MAX_BANK_ROWS + 50) all.push(Array.from({ length: width }, (_, i) => cellText(row.getCell(i + 1).value))) })
  return headerFromRows(all)
}

function standardRows(t: BankTable, what: string): BankTable {
  const rows = t.rows.filter((r) => r[0] !== "" && r[2] !== "")
  if (rows.length === 0) throw new BankFileError(`Aucune opération trouvée dans ce ${what}.`)
  return { header: t.header, rows }
}

/**
 * Ramène n'importe quel relevé à un CSV canonique. PDF : lecture exacte du texte et des colonnes du relevé quand il en contient ;
 * PDF scanné ou photo : lecture par reconnaissance si elle est activée, sinon refus explicite (jamais de montant inventé).
 */
export async function convertBankFile(buf: Buffer, opts: { ai?: BankAiReader | null } = {}): Promise<ConvertedBankFile> {
  if (buf.length === 0) throw new BankFileError("Fichier vide.")
  if (buf.length > MAX_BANK_FILE_BYTES) throw new BankFileError("Fichier trop volumineux (10 Mo maximum).")
  const kind = detectBankFileKind(buf)
  const sourceSha256 = createHash("sha256").update(buf).digest("hex")
  let table: BankTable, verify = false, note: string | null = null
  if (kind === "csv") {
    const text = decodeBankText(buf)
    const first = text.split(/\r?\n/, 1)[0] ?? ""
    const tabs = (first.match(/\t/g) ?? []).length
    if (tabs > 0 && tabs >= (first.match(/[;,]/g) ?? []).length) {
      table = headerFromRows(text.split(/\r?\n/).map((l) => l.split("\t").map((c) => c.trim())))
    } else {
      if (!/[;,]/.test(first)) throw new BankFileError("Format non reconnu. Formats acceptés : PDF, CSV, Excel (.xlsx), OFX, QIF, CAMT.053, MT940, photo.")
      // CSV natif : texte transmis tel quel (empreinte du relevé inchangée par rapport aux imports CSV antérieurs).
      if (Buffer.byteLength(text, "utf8") > MAX_BANK_BYTES) throw new BankFileError("Relevé trop volumineux (2 Mo de données maximum).")
      return { kind, text, sourceSha256: null, verify: false, note: null }
    }
  } else if (kind === "ofx") table = standardRows(parseOfx(decodeBankText(buf)), "fichier OFX")
  else if (kind === "qif") table = standardRows(parseQif(decodeBankText(buf)), "fichier QIF")
  else if (kind === "camt") table = standardRows(parseCamt(decodeBankText(buf)), "fichier CAMT")
  else if (kind === "mt940") table = standardRows(parseMt940(decodeBankText(buf)), "fichier MT940")
  else if (kind === "html") table = parseHtmlTable(decodeBankText(buf))
  else if (kind === "xlsx") table = await parseXlsx(buf)
  else if (kind === "xls") throw new BankFileError("Ancien format Excel (.xls) : enregistrez le classeur en .xlsx, ou téléchargez le relevé en PDF, CSV ou OFX depuis votre banque.")
  else {
    let read: BankTable | null = null
    if (kind === "pdf") {
      let lines
      try { lines = await readPdfLines(buf) } catch { throw new BankFileError("PDF illisible ou protégé par mot de passe.") }
      read = parseStatementLines(lines)
    }
    if (read && read.rows.length > 0) note = "Opérations lues dans le texte du PDF. Comparez le nombre d'opérations et les totaux avec votre relevé avant d'importer."
    else {
      if (!opts.ai) throw new BankFileError(kind === "pdf" ? "Ce PDF ne contient pas de tableau d'opérations lisible (relevé scanné ou mise en page non reconnue) et la lecture automatique des documents n'est pas activée. Téléchargez le relevé en CSV ou OFX depuis votre banque." : "La lecture automatique des photos n'est pas activée : importez le relevé en PDF, CSV ou OFX.")
      try { read = await opts.ai({ data: buf, mime: sniffMime(buf) ?? "application/pdf" }) } catch (e) { throw new BankFileError(e instanceof Error && e.message ? e.message : "Lecture automatique impossible.") }
      note = "Opérations lues par reconnaissance automatique du document : une erreur de lecture est possible. Comparez le nombre d'opérations et les totaux avec votre relevé avant d'importer."
    }
    table = standardRows(read, kind === "pdf" ? "PDF" : "document")
    verify = true
  }
  if (table.header.length === 0 || table.rows.length === 0) throw new BankFileError("Aucune opération trouvée dans ce fichier.")
  if (table.rows.length > MAX_BANK_ROWS) throw new BankFileError(`Trop de lignes (${table.rows.length}, maximum ${MAX_BANK_ROWS}).`)
  const text = tableToCsv(table)
  if (Buffer.byteLength(text, "utf8") > MAX_BANK_BYTES) throw new BankFileError("Relevé trop volumineux (2 Mo de données maximum).")
  return { kind, text, sourceSha256, verify, note }
}

/** Nombre d'opérations et totaux d'un tableau au format standard (colonne « Montant » signée) — contrôle visuel avant import. */
export function summarizeStandardTable(rows: string[][]): { count: number; debitCents: bigint; creditCents: bigint } {
  let debitCents = BigInt(0), creditCents = BigInt(0), count = 0
  for (const r of rows) {
    const a = parseBankAmount(r[2] ?? "")
    if (a === null || a === BigInt(0)) continue
    count++
    if (a < BigInt(0)) debitCents += -a; else creditCents += a
  }
  return { count, debitCents, creditCents }
}
