// ═══════════════════════════════════════════════════════════════════════════
// SPEC-INVOICE-IMPORT-001 — service d'import des factures clients et avoirs (autorité métier ; actions = enveloppes fines).
// Contexte = requireBillingAdmin + drapeau INVOICE_IMPORT_ENABLED ; `companyId` toujours issu de la session.
// Garanties : aucune écriture dans `invoices`, `invoice_payments`, `document_counters`, `billing_mail_logs`, journaux comptables
// ni `supplier_invoices`. Une pièce déjà importée n'est jamais modifiée (seul un PDF manquant peut être ajouté à une pièce identique).
// ═══════════════════════════════════════════════════════════════════════════
import { checkAiAccess } from "@/lib/ai/ai-access"
import { createHash, randomUUID } from "node:crypto"
import { Prisma, type PrismaClient } from "@prisma/client"
import type { LifecycleResult } from "@/lib/billing/quotes/quote-lifecycle.core"
import { LifecycleAbort, withLifecycleAbort } from "@/lib/billing/lifecycle-abort"
import { MAX_OCR_FILE_BYTES, sniffMime } from "@/lib/accounting/c5/ocr-provider"
import { analyzeBatch, rowContentHash, summarize, type AnalysisState, type ExistingImported } from "./analyze"
import { nameKey, numberKey } from "./normalize"
import { extractDocument, type ExtractedDocument, type OwnCompany } from "./pdf-extract"
import { clientNameFromFileName, existingClientByName, invoiceNumberFromFileName, isPlausibleNumber } from "./client-hint"
import { TabularError, guessMapping, headerLabels, headerSignature, readTable, tableToPreviewRows, validateMapping, type Cell } from "./tabular"
import { ZipError, isZip, readZip } from "./zip"
import type { AnalyzedRow, BatchSummary, ColumnMapping, ImportRowKind, ImportSourceSystem, ImportStatus, PreviewRow } from "./types"

type Db = PrismaClient
type Tx = Prisma.TransactionClient
export interface ImportContext { companyId: string; userId: string }

export const MAX_BATCH_ROWS = 2000
export const MAX_BATCH_FILES = 500
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024
export const MAX_LIST_PAGE = 100_000
/** Un lot resté en aperçu sans modification pendant ce délai est annulé, ses pièces purgées (m3). */
export const STALE_PREVIEW_MS = 30 * 24 * 60 * 60 * 1000
/** Budget de lecture (texte, OCR) d'UN dépôt : au-delà, les pièces restantes ne sont pas traitées et l'utilisateur redépose le fichier. */
export const EXTRACTION_BUDGET_MS = 40_000
/** Durée maximale accordée à la lecture d'une pièce (l'OCR existant peut attendre 60 s) : au-delà, ligne à compléter à la main. */
export const EXTRACTION_PER_FILE_MS = 20_000
/** Le lot est enregistré toutes les N pièces : une interruption ne perd au plus que N lectures. */
export const SAVE_EVERY_FILES = 5
/** Une pièce sans facture ni lot en aperçu est purgée après ce délai (dépôt interrompu, lot abandonné puis annulé). */
export const ORPHAN_FILE_GRACE_MS = 60 * 60 * 1000

export const IMPORT_ERRORS = {
  notFound: "Import introuvable.",
  closed: "Cet import est déjà validé ou annulé.",
  stale: "L'import a été modifié entretemps : rechargez la page.",
  empty: "Fichier vide.",
  tooLarge: "Fichier trop volumineux.",
  unsupported: "Format non pris en charge : PDF, JPEG, PNG, CSV, XLSX ou ZIP.",
  oneTable: "Un seul fichier de données (CSV ou Excel) par import : créez un nouvel import pour un autre export.",
  tooManyRows: `Trop de lignes dans cet import (maximum ${MAX_BATCH_ROWS}).`,
  tooManyFiles: `Trop de pièces dans cet import (maximum ${MAX_BATCH_FILES}).`,
  blocked: "Des lignes demandent encore une correction ou une confirmation.",
  nothing: "Aucune pièce à importer dans ce lot.",
  concurrent: "Une pièce de ce lot vient d'être importée par un autre utilisateur : rechargez l'aperçu.",
} as const

type JsonCell = string | number | null
interface StoredTable { file: string; cells: JsonCell[][] }
/** Contenu de `invoice_import_batches.rows` : lignes d'aperçu + tableau source (pour ré-associer les colonnes). */
interface BatchDocument { rows: PreviewRow[]; table: StoredTable | null }

const emptyDoc = (): BatchDocument => ({ rows: [], table: null })
function readDoc(raw: Prisma.JsonValue): BatchDocument {
  const d = raw as unknown as Partial<BatchDocument> | null
  return { rows: Array.isArray(d?.rows) ? (d.rows as PreviewRow[]) : [], table: d?.table ?? null }
}
const toJson = (doc: BatchDocument): Prisma.InputJsonValue => doc as unknown as Prisma.InputJsonValue
const jsonCell = (c: Cell): JsonCell => (c instanceof Date ? (Number.isNaN(c.getTime()) ? null : c.toISOString().slice(0, 10)) : c)

export async function createBatch(db: Db, ctx: ImportContext, input: { sourceSystem: ImportSourceSystem; sourceLabel: string | null }): Promise<{ id: string }> {
  await expireStalePreviews(db, ctx).catch((e) => console.error("[invoice-import] expiration des aperçus anciens en échec", e instanceof Error ? e.name : "erreur"))
  await purgeOrphanFiles(db, ctx).catch((e) => console.error("[invoice-import] purge des pièces orphelines en échec", e instanceof Error ? e.name : "erreur"))
  return db.invoiceImportBatch.create({
    data: { companyId: ctx.companyId, sourceSystem: input.sourceSystem, sourceLabel: input.sourceSystem === "OTHER" ? input.sourceLabel?.trim().slice(0, 80) || null : null, rows: toJson(emptyDoc()), createdById: ctx.userId },
    select: { id: true },
  })
}

async function loadPreviewBatch(db: Db | Tx, ctx: ImportContext, batchId: string) {
  const batch = await db.invoiceImportBatch.findFirst({ where: { id: batchId, companyId: ctx.companyId } })
  if (!batch) return { ok: false as const, error: IMPORT_ERRORS.notFound }
  if (batch.status !== "PREVIEW") return { ok: false as const, error: IMPORT_ERRORS.closed }
  return { ok: true as const, batch, doc: readDoc(batch.rows) }
}

/** Écriture du lot sous verrou optimiste : un écrivain concurrent fait échouer l'autre (jamais de fusion silencieuse). */
async function saveDoc(db: Db | Tx, ctx: ImportContext, batchId: string, version: number, doc: BatchDocument, extra: Prisma.InvoiceImportBatchUpdateManyMutationInput = {}): Promise<boolean> {
  const r = await db.invoiceImportBatch.updateMany({ where: { id: batchId, companyId: ctx.companyId, status: "PREVIEW", version }, data: { ...extra, rows: toJson(doc), version: { increment: 1 } } })
  return r.count === 1
}

/** Stocke une pièce (type par signature binaire, taille, empreinte) ; même empreinte dans la société ⇒ pièce existante réutilisée. */
async function storeFile(db: Db, ctx: ImportContext, data: Buffer, name: string): Promise<LifecycleResult<{ id: string; mime: string }>> {
  if (data.length === 0) return { ok: false, error: IMPORT_ERRORS.empty }
  if (data.length > MAX_OCR_FILE_BYTES) return { ok: false, error: `« ${name} » dépasse 10 Mo.` }
  const mime = sniffMime(data)
  if (!mime) return { ok: false, error: `« ${name} » : type de fichier refusé.` }
  const sha256 = createHash("sha256").update(data).digest("hex")
  const where = { companyId_sha256: { companyId: ctx.companyId, sha256 } }
  const existing = await db.importedDocumentFile.findUnique({ where, select: { id: true } })
  if (existing) {
    // Pièce sans facture réutilisée par ce dépôt : son horodatage repart, pour qu'une purge concurrente ne la supprime pas
    // avant l'enregistrement du lot (`createdAt` vaut ici « dernier dépôt », seul usage : le délai de grâce de la purge).
    await db.importedDocumentFile.updateMany({ where: { id: existing.id, companyId: ctx.companyId, invoices: { none: {} } }, data: { createdAt: new Date() } })
    return { ok: true, value: { id: existing.id, mime } }
  }
  try {
    const f = await db.importedDocumentFile.create({ data: { companyId: ctx.companyId, sha256, mime, size: data.length, data, originalName: name.slice(0, 200) }, select: { id: true } })
    return { ok: true, value: { id: f.id, mime } }
  } catch (e) {
    if (!(e instanceof Prisma.PrismaClientKnownRequestError) || e.code !== "P2002") throw e
    const winner = await db.importedDocumentFile.findUnique({ where, select: { id: true } })
    if (!winner) throw e
    return { ok: true, value: { id: winner.id, mime } }
  }
}

const baseName = (n: string): string => (n.replace(/\\/g, "/").split("/").pop() ?? n).trim()
const stem = (n: string): string => baseName(n).replace(/\.[A-Za-z0-9]{1,5}$/, "")

/** Ligne du tableau à laquelle rattacher un PDF : nom de fichier attendu, sinon numéro de pièce contenu dans le nom du PDF. */
function findRowForFile(rows: PreviewRow[], fileName: string): PreviewRow | null {
  const free = rows.filter((r) => r.origin.type === "table" && !r.fileId)
  const lower = baseName(fileName).toLowerCase()
  const byName = free.filter((r) => r.expectedFileName && (r.expectedFileName.toLowerCase() === lower || stem(r.expectedFileName).toLowerCase() === stem(fileName).toLowerCase()))
  if (byName.length === 1) return byName[0]
  const key = numberKey(stem(fileName))
  // Numéro complet présent dans le nom du fichier ; le plus long l'emporte, et il doit être unique (« F-12 » ne capte pas « F-123.pdf »).
  const byNumber = free.filter((r) => { const k = numberKey(r.number); return k.length >= 3 && key.includes(k) }).sort((a, b) => numberKey(b.number).length - numberKey(a.number).length)
  if (byNumber.length === 0) return null
  const best = numberKey(byNumber[0].number).length
  return byNumber.filter((r) => numberKey(r.number).length === best).length === 1 ? byNumber[0] : null
}

function rowFromExtraction(x: ExtractedDocument, fileName: string, fileId: string, clientHint: string, clientGuessed = false): PreviewRow {
  const kind: ImportRowKind = x.kind ?? "INVOICE"
  return {
    id: randomUUID(), origin: { type: "pdf", file: fileName.slice(0, 200) }, kind, number: x.number ?? "", clientName: clientHint, clientId: null, createClient: false, worksiteId: null,
    issueDate: x.issueDate, dueDate: x.dueDate, htCents: x.htCents?.toString() ?? null, vatCents: x.vatCents?.toString() ?? null, ttcCents: x.ttcCents?.toString() ?? null,
    sourceStatus: null, status: "UNKNOWN" as ImportStatus, sourceReference: null, creditedNumber: x.creditedNumber, fileId, fileName: baseName(fileName).slice(0, 200), expectedFileName: null,
    decision: null, excluded: false, extractionNote: x.note, ...(clientGuessed ? { clientGuessed: true } : {}),
  }
}

/**
 * Client dont le nom figure dans le texte du PDF — retenu seulement s'il est unique (sinon l'utilisateur choisit).
 * `labelled` : le nom figure sur une ligne qui désigne le destinataire (« Client : … », « Facturé à … »). Sans cela, le nom
 * peut n'être qu'un lieu ou une mention en passant : la ligne demandera une confirmation (m2).
 */
export function clientHintFromText(text: string, clients: { name: string }[], own: OwnCompany): { name: string; labelled: boolean } | null {
  const hay = ` ${nameKey(text)} `
  const ownKey = nameKey(own.name)
  const hits = clients.filter((c) => { const k = nameKey(c.name); return k.length >= 4 && k !== ownKey && hay.includes(` ${k} `) })
  if (hits.length !== 1) return null
  const key = ` ${nameKey(hits[0].name)} `
  // Libellé de destinataire sur la même ligne, ou seul sur la ligne du dessus (« Facturé à » puis le nom à la ligne).
  // Comparaison sur texte normalisé (sans accents ni ponctuation), nom du client retiré : un client nommé « Client Test »
  // ne se désigne pas lui-même comme destinataire.
  const LABEL = /(?:^| )(?:client|destinataire|facturee? a|adressee? a|livree? a)(?: |$)/
  const lines = text.split("\n").map((line) => ` ${nameKey(line)} `)
  const labelled = lines.some((line, i) => line.includes(key) && (LABEL.test(line.replace(key, " ").trim()) || (i > 0 && lines[i - 1].trim().length <= 40 && !lines[i - 1].includes(key) && LABEL.test(lines[i - 1].trim()))))
  return { name: hits[0].name, labelled }
}

/** Un scan dont le nom de fichier dit « avoir » est proposé comme avoir (m1) : l'OCR existant ne lit pas la nature de la pièce. */
function looksLikeCreditNoteFile(fileName: string): boolean {
  return /(^|[^a-z])(avoir|credit[-_ ]?note|note[-_ ]de[-_ ]credit)([^a-z]|$)/i.test(stem(fileName).normalize("NFD").replace(/[\u0300-\u036f]/g, ""))
}

export interface AddFileResult { added: number; attached: number; tables: number; warnings: string[]; /** Pièces non traitées (budget de temps épuisé, ou lot plein) : ni stockées ni lues. */ remaining: number }
export interface AddFileDeps { extract?: typeof extractDocument; now?: () => number; budgetMs?: number; perFileMs?: number; /** Plafond de pièces du lot (tests) ; défaut MAX_BATCH_FILES. */ maxFiles?: number }

const UNREAD = (note: string): ExtractedDocument => ({ kind: null, number: null, issueDate: null, dueDate: null, htCents: null, vatCents: null, ttcCents: null, issuerName: null, issuerSiret: null, creditedNumber: null, text: "", method: "NONE", note })

/** Lecture d'une pièce bornée dans le temps ; une erreur ou un dépassement devient une ligne à compléter (la pièce est conservée). */
async function extractBounded(extract: typeof extractDocument, file: { data: Buffer; mime: string }, own: OwnCompany, ms: number): Promise<ExtractedDocument> {
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([
      extract(file, own),
      new Promise<ExtractedDocument>((resolve) => { timer = setTimeout(() => resolve(UNREAD("Lecture automatique trop longue pour ce document : saisissez les champs.")), ms) }),
    ])
  } catch (e) {
    console.error("[invoice-import] lecture d'une pièce en échec", e instanceof Error ? `${e.name}: ${e.message.slice(0, 200)}` : "erreur")
    return UNREAD("Lecture automatique impossible pour ce document : saisissez les champs.")
  } finally { if (timer) clearTimeout(timer) }
}

/**
 * Ajoute un fichier au lot : ZIP (données + PDF), CSV/XLSX (un seul par lot), PDF ou image (scan).
 * Les lectures lourdes (ZIP, PDF, OCR) se font HORS transaction ; l'écriture finale est une mise à jour sous verrou optimiste.
 */
export async function addFileToBatch(db: Db, ctx: ImportContext, batchId: string, file: { name: string; data: Buffer }, deps: AddFileDeps = {}): Promise<LifecycleResult<AddFileResult>> {
  const loaded = await loadPreviewBatch(db, ctx, batchId)
  if (!loaded.ok) return loaded
  const { batch, doc } = loaded
  if (file.data.length === 0) return { ok: false, error: IMPORT_ERRORS.empty }
  if (file.data.length > MAX_UPLOAD_BYTES) return { ok: false, error: IMPORT_ERRORS.tooLarge }

  const isXlsx = /\.xlsx$/i.test(file.name)
  let entries: { name: string; data: Buffer }[]
  if (isZip(file.data) && !isXlsx) {
    try { entries = readZip(file.data) } catch (e) { if (e instanceof ZipError) return { ok: false, error: e.message }; throw e }
    if (entries.length === 0) return { ok: false, error: "Archive vide." }
  } else entries = [{ name: baseName(file.name), data: file.data }]

  const tables = entries.filter((e) => /\.(csv|txt|xlsx|xls)$/i.test(e.name))
  const documents = entries.filter((e) => !tables.includes(e))
  if (tables.length > 1 || (tables.length === 1 && doc.table)) return { ok: false, error: IMPORT_ERRORS.oneTable }

  const result: AddFileResult = { added: 0, attached: 0, tables: 0, warnings: [], remaining: 0 }
  let version = batch.version
  const extra = (): Prisma.InvoiceImportBatchUpdateManyMutationInput => ({ mapping: mapping ? (mapping as unknown as Prisma.InputJsonValue) : undefined, headerSignature: signature })
  let mapping = batch.mapping as ColumnMapping | null
  let signature = batch.headerSignature

  // 1. Tableau de données : association mémorisée pour ce logiciel et ces en-têtes, sinon devinée (toujours modifiable).
  if (tables.length === 1) {
    let cells: JsonCell[][]
    try { cells = (await readTable(tables[0].data, tables[0].name)).rows.map((r) => r.map(jsonCell)) } catch (e) { if (e instanceof TabularError) return { ok: false, error: e.message }; throw e }
    const guessed = guessMapping(cells)
    signature = headerSignature(cells, guessed.headerRows)
    const remembered = await db.invoiceImportBatch.findFirst({
      where: { companyId: ctx.companyId, sourceSystem: batch.sourceSystem, sourceLabel: batch.sourceLabel, headerSignature: signature, status: "COMMITTED", NOT: { mapping: { equals: Prisma.DbNull } } },
      orderBy: { committedAt: "desc" }, select: { mapping: true },
    })
    const width = cells.reduce((m, r) => Math.max(m, r.length), 0)
    const candidate = remembered?.mapping as ColumnMapping | undefined
    mapping = candidate && validateMapping(candidate, width) === null ? candidate : guessed
    doc.table = { file: tables[0].name, cells }
    const rows = mapping.number === undefined ? [] : tableToPreviewRows({ rows: cells, sheetName: null }, mapping, tables[0].name, randomUUID)
    if (mapping.number === undefined) result.warnings.push("Colonne du numéro de pièce non reconnue : associez les colonnes pour afficher les lignes.")
    // Un PDF déjà déposé pour la même pièce est rattaché à la ligne du tableau (qui fait foi) et sa ligne propre disparaît.
    for (const r of rows) {
      const k = numberKey(r.number)
      const twin = k ? doc.rows.find((p) => p.origin.type === "pdf" && p.kind !== "SUPPLIER" && numberKey(p.number) === k && p.fileId) : undefined
      if (twin) { r.fileId = twin.fileId; r.fileName = twin.fileName; doc.rows = doc.rows.filter((p) => p !== twin); result.attached++ }
    }
    doc.rows = [...rows, ...doc.rows]
    result.tables = 1; result.added += rows.length
  }

  // 2. Pièces : rattachement par nom, sinon extraction (texte puis OCR existant) et nouvelle ligne.
  if (documents.length) {
    const [company, clients] = await Promise.all([
      db.company.findUniqueOrThrow({ where: { id: ctx.companyId }, select: { name: true, siret: true } }),
      db.client.findMany({ where: { companyId: ctx.companyId }, select: { name: true } }),
    ])
    // Accord de l'utilisateur et interrupteur IA de la société : sans eux, aucun document n'est envoyé à la lecture automatique.
    const access = deps.extract ? null : await checkAiAccess(db, { companyId: ctx.companyId, userId: ctx.userId })
    const aiDenied = access && !access.ok ? access.message : null
    const extract: typeof extractDocument = deps.extract ?? ((file, own) => extractDocument(file, own, { aiDenied }))
    const now = deps.now ?? Date.now
    const deadline = now() + (deps.budgetMs ?? EXTRACTION_BUDGET_MS)
    const knownFiles = new Set(doc.rows.map((r) => r.fileId).filter(Boolean))
    let already = 0, sinceSave = 0, outOfTime = false, full = 0
    for (const [index, d] of documents.entries()) {
      // Plafonds contrôlés AVANT de stocker la pièce : un lot plein ne laisse aucune pièce hors lot.
      if (doc.rows.filter((r) => r.fileId).length >= (deps.maxFiles ?? MAX_BATCH_FILES)) { result.warnings.push(IMPORT_ERRORS.tooManyFiles); result.remaining = documents.length - index; break }
      // Plafond de lignes : il ne s'applique qu'à une pièce qui CRÉERAIT une ligne ; un PDF qui se rattache par son nom à une
      // ligne du tableau reste accepté dans un lot plein.
      const target = findRowForFile(doc.rows, d.name)
      if (!target && doc.rows.length >= MAX_BATCH_ROWS) { full++; continue }
      // Budget de temps épuisé : les pièces restantes ne sont ni stockées ni lues. Redéposer le même fichier reprend là où
      // le dépôt s'est arrêté (les pièces déjà dans le lot sont reconnues par leur empreinte, sans nouvelle lecture).
      if (now() >= deadline) { result.remaining = documents.length - index; outOfTime = true; break }
      // Progression enregistrée par tranches : une interruption (durée maximale de la plateforme) ne perd pas le travail déjà fait.
      if (sinceSave >= SAVE_EVERY_FILES) {
        if (!(await saveDoc(db, ctx, batchId, version, doc, extra()))) return { ok: false, error: IMPORT_ERRORS.stale }
        version++; sinceSave = 0
      }
      const stored = await storeFile(db, ctx, d.data, d.name)
      if (!stored.ok) { result.warnings.push(stored.error); continue }
      if (knownFiles.has(stored.value.id)) { already++; continue }
      knownFiles.add(stored.value.id)
      sinceSave++
      if (target) { target.fileId = stored.value.id; target.fileName = baseName(d.name).slice(0, 200); result.attached++; continue }
      const raw = await extractBounded(extract, { data: d.data, mime: stored.value.mime }, company, Math.max(1_000, Math.min(deps.perFileMs ?? EXTRACTION_PER_FILE_MS, deadline - now())))
      // Numéro illisible dans le PDF (« um ») : celui du nom du fichier (ex. « 2603-F-2026-001 »), à vérifier dans l'aperçu.
      const numbered = isPlausibleNumber(raw.number) ? raw : { ...raw, number: invoiceNumberFromFileName(d.name, company.name) || null }
      const x = numbered.method === "OCR" && numbered.kind === "INVOICE" && looksLikeCreditNoteFile(d.name)
        ? { ...numbered, kind: "CREDIT_NOTE" as const, note: [numbered.note, "Document proposé comme avoir d'après le nom du fichier : vérifiez le type de pièce."].filter(Boolean).join(" ") }
        : numbered
      const k = x.number ? numberKey(x.number) : ""
      const byNumber = k && x.kind !== "SUPPLIER" ? doc.rows.filter((r) => r.origin.type === "table" && !r.fileId && numberKey(r.number) === k) : []
      if (byNumber.length === 1) { byNumber[0].fileId = stored.value.id; byNumber[0].fileName = baseName(d.name).slice(0, 200); result.attached++; continue }
      // Client : nom d'un client existant trouvé dans le texte, sinon nom lu dans le nom du fichier (simple proposition).
      const fromFile = clientNameFromFileName(d.name, company.name)
      const fromText = x.text ? clientHintFromText(x.text, clients, company) : null
      const fileClient = fromFile ? existingClientByName(fromFile, clients)?.name ?? fromFile : ""
      const hint = fromText?.name || fileClient
      // Nom trouvé dans le texte libre, sans libellé de destinataire ni appui du nom de fichier : simple supposition, à confirmer.
      const guessed = !!fromText && !fromText.labelled && nameKey(fileClient) !== nameKey(fromText.name)
      doc.rows.push(rowFromExtraction(x, d.name, stored.value.id, x.kind === "SUPPLIER" ? "" : hint, x.kind !== "SUPPLIER" && guessed))
      result.added++
    }
    if (already) result.warnings.push(already === 1 ? "1 pièce déjà présente dans cet import : ignorée." : `${already} pièces déjà présentes dans cet import : ignorées.`)
    if (full) { result.remaining += full; result.warnings.push(IMPORT_ERRORS.tooManyRows) }
    if (outOfTime) result.warnings.push(`${result.remaining} pièce(s) non traitée(s) faute de temps : redéposez le même fichier pour continuer, rien ne sera lu deux fois.`)
  }

  if (doc.rows.length > MAX_BATCH_ROWS) return { ok: false, error: IMPORT_ERRORS.tooManyRows }
  if (!(await saveDoc(db, ctx, batchId, version, doc, extra()))) return { ok: false, error: IMPORT_ERRORS.stale }
  return { ok: true, value: result }
}

/** Ré-associe les colonnes : les lignes issues du tableau sont régénérées (PDF déjà rattachés conservés), les lignes PDF intactes. */
export async function updateBatchMapping(db: Db, ctx: ImportContext, batchId: string, version: number, mapping: ColumnMapping): Promise<LifecycleResult> {
  const loaded = await loadPreviewBatch(db, ctx, batchId)
  if (!loaded.ok) return loaded
  const { doc } = loaded
  if (!doc.table) return { ok: false, error: "Cet import ne contient pas de fichier de données." }
  const width = doc.table.cells.reduce((m, r) => Math.max(m, r.length), 0)
  const invalid = validateMapping(mapping, width)
  if (invalid) return { ok: false, error: invalid }
  const previous = doc.rows.filter((r) => r.origin.type === "table")
  const rows = tableToPreviewRows({ rows: doc.table.cells, sheetName: null }, mapping, doc.table.file, randomUUID)
  const files = previous.filter((r) => r.fileId).map((r) => ({ fileId: r.fileId as string, fileName: r.fileName ?? "" }))
  const orphans: PreviewRow[] = []
  for (const f of files) {
    const target = findRowForFile(rows, f.fileName)
    if (target) { target.fileId = f.fileId; target.fileName = f.fileName }
    else orphans.push({ ...rowFromExtraction({ kind: null, number: null, issueDate: null, dueDate: null, htCents: null, vatCents: null, ttcCents: null, issuerName: null, issuerSiret: null, creditedNumber: null, text: "", method: "NONE", note: "PDF non rattaché après la nouvelle association des colonnes : complétez ou excluez." }, f.fileName, f.fileId, "") })
  }
  doc.rows = [...rows, ...doc.rows.filter((r) => r.origin.type === "pdf"), ...orphans]
  if (doc.rows.length > MAX_BATCH_ROWS) return { ok: false, error: IMPORT_ERRORS.tooManyRows }
  return (await saveDoc(db, ctx, batchId, version, doc, { mapping: mapping as unknown as Prisma.InputJsonValue, headerSignature: headerSignature(doc.table.cells, mapping.headerRows) })) ? { ok: true, value: undefined } : { ok: false, error: IMPORT_ERRORS.stale }
}

export interface RowPatch {
  id: string
  kind?: ImportRowKind; number?: string; clientName?: string; clientId?: string | null; createClient?: boolean; worksiteId?: string | null
  issueDate?: string | null; dueDate?: string | null; htCents?: string | null; vatCents?: string | null; ttcCents?: string | null
  status?: ImportStatus; creditedNumber?: string | null; decision?: "KEEP" | "DISTINCT" | null; excluded?: boolean
}

/** Applique les corrections de l'aperçu. Les identifiants (client, chantier) sont revérifiés dans la société à l'analyse et à la validation. */
export async function updateBatchRows(db: Db, ctx: ImportContext, batchId: string, version: number, patches: RowPatch[]): Promise<LifecycleResult> {
  const loaded = await loadPreviewBatch(db, ctx, batchId)
  if (!loaded.ok) return loaded
  const { doc } = loaded
  const byId = new Map(doc.rows.map((r) => [r.id, r]))
  for (const p of patches) {
    const row = byId.get(p.id)
    if (!row) return { ok: false, error: "Ligne introuvable dans cet import." }
    const { id: _id, ...fields } = p
    void _id
    // Seules les clés réellement fournies sont appliquées (m4) : une clé à `undefined` effacerait le champ du JSON enregistré.
    if (p.clientName !== undefined && p.clientName !== row.clientName) delete row.clientGuessed
    Object.assign(row, Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)))
    if (p.clientId) row.createClient = false
    if (p.createClient) row.clientId = null
    if (row.kind !== "CREDIT_NOTE") row.creditedNumber = null
  }
  return (await saveDoc(db, ctx, batchId, version, doc)) ? { ok: true, value: undefined } : { ok: false, error: IMPORT_ERRORS.stale }
}

const day = (d: Date | null): string | null => (d ? d.toISOString().slice(0, 10) : null)

async function loadState(db: Db | Tx, ctx: ImportContext, rows: PreviewRow[]): Promise<AnalysisState> {
  const keys = [...new Set(rows.flatMap((r) => [numberKey(r.number), r.creditedNumber ? numberKey(r.creditedNumber) : ""]).filter(Boolean))]
  const worksiteIds = [...new Set(rows.map((r) => r.worksiteId).filter((w): w is string => !!w))]
  // Pièces déjà importées : par numéro (doublon, conflit, avoir) ET par PDF (même fichier redéposé sous un autre numéro ou une autre nature).
  const fileIds = [...new Set(rows.map((r) => r.fileId).filter((f): f is string => !!f))]
  const [clients, imported, native, worksites] = await Promise.all([
    db.client.findMany({ where: { companyId: ctx.companyId }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    keys.length || fileIds.length
      ? db.importedInvoice.findMany({ where: { companyId: ctx.companyId, OR: [...(keys.length ? [{ numberKey: { in: keys } }] : []), ...(fileIds.length ? [{ fileId: { in: fileIds } }] : [])] }, include: { client: { select: { name: true } } } })
      : Promise.resolve([]),
    // Les numéros Planificator sont comparés par clé normalisée : la société n'a que quelques milliers de pièces au plus.
    db.invoice.findMany({ where: { companyId: ctx.companyId }, select: { id: true, number: true, kind: true } }),
    worksiteIds.length ? db.worksite.findMany({ where: { companyId: ctx.companyId, id: { in: worksiteIds } }, select: { id: true, clientId: true } }) : Promise.resolve([]),
  ])
  const wanted = new Set(keys)
  return {
    clients,
    imported: imported.map((e): ExistingImported => ({
      id: e.id, kind: e.kind, number: e.number, numberKey: e.numberKey, contentHash: e.contentHash, fileId: e.fileId, clientId: e.clientId, clientName: e.client.name,
      issueDate: day(e.issueDate) as string, dueDate: day(e.dueDate), htCents: e.totalHTCents.toString(), vatCents: e.vatCents.toString(), ttcCents: e.totalTTCCents.toString(), status: e.status, creditedNumber: e.creditedNumber,
    })),
    native: native.filter((n) => wanted.has(numberKey(n.number))),
    worksiteIds: new Set(worksites.map((w) => w.id)),
    worksiteClient: new Map(worksites.map((w) => [w.id, w.clientId])),
  }
}

export interface BatchView {
  id: string; status: string; sourceSystem: string; sourceLabel: string | null; version: number; createdAt: Date; committedAt: Date | null
  analyzed: AnalyzedRow[]; summary: BatchSummary
  table: { file: string; headers: string[]; sample: JsonCell[][]; mapping: ColumnMapping } | null
}

export async function getBatchView(db: Db, ctx: ImportContext, batchId: string): Promise<BatchView | null> {
  const batch = await db.invoiceImportBatch.findFirst({ where: { id: batchId, companyId: ctx.companyId } })
  if (!batch) return null
  const doc = readDoc(batch.rows)
  // Lot clos : l'aperçu est figé (résumé enregistré) ; lot ouvert : analyse recalculée sur l'état courant de la base.
  const analyzed = batch.status === "PREVIEW" ? analyzeBatch(doc.rows, await loadState(db, ctx, doc.rows)) : []
  const mapping = batch.mapping as ColumnMapping | null
  return {
    id: batch.id, status: batch.status, sourceSystem: batch.sourceSystem, sourceLabel: batch.sourceLabel, version: batch.version, createdAt: batch.createdAt, committedAt: batch.committedAt,
    analyzed, summary: batch.status === "PREVIEW" ? summarize(analyzed) : ((batch.summary as unknown as BatchSummary | null) ?? summarize([])),
    table: doc.table && mapping && batch.status === "PREVIEW" ? { file: doc.table.file, headers: headerLabels(doc.table.cells, mapping.headerRows), sample: doc.table.cells.slice(mapping.headerRows, mapping.headerRows + 3), mapping } : null,
  }
}

const utcDay = (s: string): Date => new Date(`${s}T00:00:00Z`)

/**
 * Validation : transaction unique, tout ou rien. Le lot passe PREVIEW → COMMITTED sous verrou optimiste AVANT toute écriture
 * (deux validations simultanées : une seule gagne), l'analyse est refaite dans la transaction, puis les pièces sont créées.
 */
export async function commitBatch(db: Db, ctx: ImportContext, batchId: string, version: number): Promise<LifecycleResult<BatchSummary>> {
  return withLifecycleAbort(async () => {
    try {
      return await db.$transaction(async (tx) => {
        const loaded = await loadPreviewBatch(tx, ctx, batchId)
        if (!loaded.ok) return loaded
        const { batch, doc } = loaded
        const claimed = await tx.invoiceImportBatch.updateMany({ where: { id: batchId, companyId: ctx.companyId, status: "PREVIEW", version }, data: { status: "COMMITTED", committedAt: new Date(), committedById: ctx.userId, version: { increment: 1 } } })
        if (claimed.count !== 1) return { ok: false as const, error: IMPORT_ERRORS.stale }

        const analyzed = analyzeBatch(doc.rows, await loadState(tx, ctx, doc.rows))
        const summary = summarize(analyzed)
        if (summary.blocked > 0) throw new LifecycleAbort(IMPORT_ERRORS.blocked)
        if (summary.toImport + summary.toAttach === 0) throw new LifecycleAbort(IMPORT_ERRORS.nothing)

        // Pièces jointes : revérifiées dans la société (un identifiant de fichier ne vient jamais du navigateur sans contrôle).
        const fileIds = [...new Set(analyzed.filter((a) => a.outcome === "IMPORT" || a.outcome === "ATTACH").map((a) => a.row.fileId).filter((f): f is string => !!f))]
        const files = fileIds.length ? await tx.importedDocumentFile.findMany({ where: { companyId: ctx.companyId, id: { in: fileIds } }, select: { id: true } }) : []
        if (files.length !== fileIds.length) throw new LifecycleAbort("Une pièce jointe de cet import est introuvable.")

        // Clients créés sur choix explicite uniquement ; un même nom dans le lot ne crée qu'un client.
        const created = new Map<string, string>()
        const clientIdOf = async (a: AnalyzedRow): Promise<string> => {
          if (a.resolvedClientId) return a.resolvedClientId
          if (!a.row.createClient) throw new LifecycleAbort(IMPORT_ERRORS.blocked)
          const key = nameKey(a.row.clientName)
          const known = created.get(key)
          if (known) return known
          const c = await tx.client.create({ data: { companyId: ctx.companyId, name: a.row.clientName.trim().slice(0, 200), notes: `Créé par l'import de factures (${batch.sourceLabel ?? batch.sourceSystem}).` }, select: { id: true } })
          created.set(key, c.id)
          return c.id
        }

        const batchRowToInvoiceId = new Map<string, string>()
        const toImport = analyzed.filter((a) => a.outcome === "IMPORT")
        // Factures d'abord : un avoir du même lot peut alors référencer sa facture d'origine.
        for (const a of [...toImport.filter((x) => x.row.kind === "INVOICE"), ...toImport.filter((x) => x.row.kind === "CREDIT_NOTE")]) {
          const r = a.row
          const clientId = await clientIdOf(a)
          const creditedImportedInvoiceId = a.credited?.type === "IMPORTED" ? a.credited.id : a.credited?.type === "BATCH" ? batchRowToInvoiceId.get(a.credited.id) ?? null : null
          const inv = await tx.importedInvoice.create({
            data: {
              companyId: ctx.companyId, batchId, kind: r.kind as "INVOICE" | "CREDIT_NOTE", sourceSystem: batch.sourceLabel ?? batch.sourceSystem, sourceReference: r.sourceReference, sourceStatus: r.sourceStatus, status: r.status,
              number: r.number.trim().slice(0, 64), numberKey: numberKey(r.number), clientId, worksiteId: r.worksiteId,
              issueDate: utcDay(r.issueDate as string), dueDate: r.dueDate ? utcDay(r.dueDate) : null,
              totalHTCents: BigInt(r.htCents as string), vatCents: BigInt(r.vatCents as string), totalTTCCents: BigInt(r.ttcCents as string),
              creditedNumber: r.kind === "CREDIT_NOTE" ? r.creditedNumber : null, creditedImportedInvoiceId, creditedInvoiceId: a.credited?.type === "NATIVE" ? a.credited.id : null,
              fileId: r.fileId, contentHash: rowContentHash(r, clientId), createdById: ctx.userId,
            },
            select: { id: true },
          })
          batchRowToInvoiceId.set(r.id, inv.id)
        }
        // Pièce identique déjà importée sans PDF : seul le PDF manquant est ajouté (aucune autre donnée modifiée).
        for (const a of analyzed.filter((x) => x.outcome === "ATTACH")) {
          const attached = await tx.importedInvoice.updateMany({ where: { id: a.conflict?.existingId, companyId: ctx.companyId, fileId: null }, data: { fileId: a.row.fileId, updatedById: ctx.userId } })
          // La pièce a reçu un PDF entre l'analyse et l'écriture (m6) : rien n'a été ajouté, le résumé serait faux — tout est annulé.
          if (attached.count !== 1) throw new LifecycleAbort(IMPORT_ERRORS.concurrent)
        }

        await tx.invoiceImportBatch.update({ where: { id: batchId }, data: { summary: summary as unknown as Prisma.InputJsonValue } })
        await tx.historyLog.create({ data: { companyId: ctx.companyId, actorId: ctx.userId, action: "CREATED", entityType: "InvoiceImportBatch", entityId: batchId, detail: `Import de factures (${batch.sourceLabel ?? batch.sourceSystem}) : ${summary.toImport} pièce(s) importée(s), ${summary.toAttach} PDF ajouté(s), ${summary.skipped} ignorée(s)` } })
        return { ok: true as const, value: summary }
      }, { timeout: 60_000, maxWait: 10_000 })
    } catch (e) {
      // Course avec un autre import : l'unicité (société, nature, numéro) arbitre ; rien n'est écrit, l'utilisateur recharge l'aperçu.
      // Seule l'unicité d'identité (société, nature, numéro) signifie « importée entretemps » (m7) ; toute autre violation remonte.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        const target = (e.meta as { target?: unknown } | undefined)?.target
        if (Array.isArray(target) ? target.includes("numberKey") : typeof target === "string" && target.includes("numberKey")) return { ok: false, error: IMPORT_ERRORS.concurrent }
      }
      throw e
    }
  })
}

/** Annule les lots restés en aperçu sans modification depuis `maxAgeMs` (m3) ; leurs pièces deviennent orphelines, donc purgeables. */
export async function expireStalePreviews(db: Db, ctx: ImportContext, now: Date = new Date(), maxAgeMs: number = STALE_PREVIEW_MS): Promise<number> {
  const r = await db.invoiceImportBatch.updateMany({
    where: { companyId: ctx.companyId, status: "PREVIEW", updatedAt: { lt: new Date(now.getTime() - maxAgeMs) } },
    data: { status: "CANCELLED", rows: toJson(emptyDoc()), version: { increment: 1 } },
  })
  return r.count
}

/**
 * Supprime les pièces de la société qui ne servent plus à rien : aucune facture importée ne les porte, aucun lot en aperçu ne
 * les référence, et elles ont dépassé le délai de grâce (un dépôt en cours stocke la pièce AVANT d'enregistrer le lot).
 * Appelée à l'ouverture et à l'annulation d'un import : pas de tâche planifiée, coût borné (identifiants seuls, 1 000 par passe).
 */
export async function purgeOrphanFiles(db: Db, ctx: ImportContext, now: Date = new Date(), graceMs: number = ORPHAN_FILE_GRACE_MS): Promise<number> {
  // Pièces protégées d'abord (lots en aperçu), puis candidates hors de cette liste, les plus anciennes en premier : un grand
  // nombre de pièces protégées ne masque jamais les vraies orphelines.
  const previews = await db.invoiceImportBatch.findMany({ where: { companyId: ctx.companyId, status: "PREVIEW" }, select: { rows: true } })
  const kept = new Set<string>()
  for (const b of previews) for (const row of readDoc(b.rows).rows) if (row.fileId) kept.add(row.fileId)
  const candidates = await db.importedDocumentFile.findMany({
    where: { companyId: ctx.companyId, createdAt: { lt: new Date(now.getTime() - graceMs) }, invoices: { none: {} }, ...(kept.size ? { id: { notIn: [...kept] } } : {}) },
    select: { id: true }, orderBy: { createdAt: "asc" }, take: 1000,
  })
  if (candidates.length === 0) return 0
  const orphans = new Set(candidates.map((c) => c.id))
  // `invoices: none` répété dans la suppression : une pièce rattachée entre la lecture et la suppression n'est jamais supprimée
  // (et la clé étrangère Restrict l'interdirait).
  const r = await db.importedDocumentFile.deleteMany({ where: { companyId: ctx.companyId, id: { in: [...orphans] }, invoices: { none: {} } } })
  return r.count
}

/** Annule un lot en aperçu et supprime ses pièces restées sans facture (non partagées avec un autre lot en cours). */
export async function cancelBatch(db: Db, ctx: ImportContext, batchId: string): Promise<LifecycleResult> {
  const loaded = await loadPreviewBatch(db, ctx, batchId)
  if (!loaded.ok) return loaded
  const mine = new Set(loaded.doc.rows.map((r) => r.fileId).filter((f): f is string => !!f))
  const r = await db.invoiceImportBatch.updateMany({ where: { id: batchId, companyId: ctx.companyId, status: "PREVIEW" }, data: { status: "CANCELLED", rows: toJson(emptyDoc()), version: { increment: 1 } } })
  if (r.count !== 1) return { ok: false, error: IMPORT_ERRORS.closed }
  if (mine.size) {
    const others = await db.invoiceImportBatch.findMany({ where: { companyId: ctx.companyId, status: "PREVIEW" }, select: { rows: true } })
    for (const o of others) for (const row of readDoc(o.rows).rows) if (row.fileId) mine.delete(row.fileId)
    if (mine.size) await db.importedDocumentFile.deleteMany({ where: { companyId: ctx.companyId, id: { in: [...mine] }, invoices: { none: {} } } })
  }
  // Pièces d'un dépôt interrompu (jamais inscrites dans un lot) : purgées ici, l'annulation ne doit pas échouer pour autant.
  await purgeOrphanFiles(db, ctx).catch((e) => console.error("[invoice-import] purge des pièces orphelines en échec", e instanceof Error ? e.name : "erreur"))
  return { ok: true, value: undefined }
}

export interface ImportedInvoiceListItem {
  id: string; kind: "INVOICE" | "CREDIT_NOTE"; number: string; clientId: string; clientName: string; worksiteName: string | null; issueDate: Date; dueDate: Date | null
  totalHTCents: bigint; vatCents: bigint; totalTTCCents: bigint; status: ImportStatus; sourceStatus: string | null; sourceSystem: string; sourceReference: string | null
  hasFile: boolean; creditedNumber: string | null; credited: { href: string | null; number: string } | null
}

export async function listImportedInvoices(db: Db, companyId: string, f: { clientId?: string; q?: string; page?: number }): Promise<{ rows: ImportedInvoiceListItem[]; total: number; page: number; pageSize: number }> {
  const pageSize = 50
  // Page bornée (m8) : `Infinity`, `NaN` ou un rang démesuré ne doivent jamais atteindre la requête.
  const requested = Math.floor(f.page ?? 1)
  const page = Number.isSafeInteger(requested) ? Math.min(Math.max(1, requested), MAX_LIST_PAGE) : 1
  const q = f.q?.trim().slice(0, 80)
  const where: Prisma.ImportedInvoiceWhereInput = {
    companyId, ...(f.clientId ? { clientId: f.clientId } : {}),
    ...(q ? { OR: [{ number: { contains: q, mode: "insensitive" } }, { client: { name: { contains: q, mode: "insensitive" } } }] } : {}),
  }
  const [total, rows] = await Promise.all([
    db.importedInvoice.count({ where }),
    db.importedInvoice.findMany({
      where, orderBy: [{ issueDate: "desc" }, { number: "desc" }], skip: (page - 1) * pageSize, take: pageSize,
      include: { client: { select: { name: true } }, worksite: { select: { name: true } }, creditedImportedInvoice: { select: { number: true } }, creditedInvoice: { select: { id: true, number: true } } },
    }),
  ])
  return {
    total, page, pageSize,
    rows: rows.map((r) => ({
      id: r.id, kind: r.kind, number: r.number, clientId: r.clientId, clientName: r.client.name, worksiteName: r.worksite?.name ?? null, issueDate: r.issueDate, dueDate: r.dueDate,
      totalHTCents: r.totalHTCents, vatCents: r.vatCents, totalTTCCents: r.totalTTCCents, status: r.status, sourceStatus: r.sourceStatus, sourceSystem: r.sourceSystem, sourceReference: r.sourceReference,
      hasFile: r.fileId !== null, creditedNumber: r.creditedNumber,
      credited: r.creditedInvoice ? { href: `/factures/${r.creditedInvoice.id}`, number: r.creditedInvoice.number } : r.creditedImportedInvoice ? { href: null, number: r.creditedImportedInvoice.number } : null,
    })),
  }
}

/** Pièce d'une facture importée, ou d'une ligne d'un lot en aperçu — toujours bornée à la société de session. */
export async function getImportedFile(db: Db, companyId: string, ref: { invoiceId: string } | { batchId: string; fileId: string }): Promise<{ data: Buffer; mime: string; originalName: string } | null> {
  let fileId: string | null
  if ("invoiceId" in ref) fileId = (await db.importedInvoice.findFirst({ where: { id: ref.invoiceId, companyId }, select: { fileId: true } }))?.fileId ?? null
  else {
    const batch = await db.invoiceImportBatch.findFirst({ where: { id: ref.batchId, companyId, status: "PREVIEW" }, select: { rows: true } })
    fileId = batch && readDoc(batch.rows).rows.some((r) => r.fileId === ref.fileId) ? ref.fileId : null
  }
  if (!fileId) return null
  const f = await db.importedDocumentFile.findFirst({ where: { id: fileId, companyId }, select: { data: true, mime: true, originalName: true } })
  return f ? { data: Buffer.from(f.data), mime: f.mime, originalName: f.originalName } : null
}
