"use server"
// Server Actions des écrans comptables C5 : garde A2 (requireAccountingAdmin, société de session), zod strict, services.
import { checkAiAccess } from "@/lib/ai/ai-access"
import { revalidatePath } from "next/cache"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { requireAccountingAdmin } from "@/lib/accounting/access/accounting-access"
import { AccountingAccessError } from "@/lib/accounting/access/accounting-access.core"
import { AccountingError, type AccountingContext } from "@/lib/accounting/engine/posting"
import { accountingErrorMessage, isoDateSchema } from "@/lib/accounting/ui/forms"
import { MoneyError, parseEuroInputToCents, parseVatRateToBp } from "@/lib/billing/money"
import { PostingError, postMissingDocuments } from "@/lib/accounting/c5/postings"
import { DocumentIntegrityError } from "@/lib/billing/document-integrity"
import { declareVat } from "@/lib/accounting/c5/vat-declaration"
import { autoReconcile, importBankStatement, matchTransaction, resolveBankCollision, resolveImportCollisions } from "@/lib/accounting/c5/bank.service"
import { guessBankMapping, parseBankCsv, previewCsv } from "@/lib/accounting/c5/bank-import"
import { autoRecordBankFuel } from "@/lib/vehicules/v3/bank-fuel-service"
import { executeExpenseCommand } from "@/lib/vehicules/v3/expense-service"
import { expenseEnabled } from "@/lib/vehicules/v3/expense-domain"
import { auth } from "@/auth"
import { OCR_ESTIMATED_FIELDS } from "@/lib/accounting/c5/ocr-provider"
import { BankFileError, MAX_BANK_FILE_BYTES, convertBankFile, type BankFileKind } from "@/lib/accounting/c5/bank-file-convert"
import { getBankAiReader } from "@/lib/accounting/c5/bank-pdf"
import { withLifecycleAbort } from "@/lib/billing/lifecycle-abort"
import { importReceivedInvoices, importSummary } from "@/lib/billing/einvoice/reception.service"
import { refuseReceivedInvoice } from "@/lib/billing/einvoice/refusal.service"
import { syncBuyerStatuses } from "@/lib/billing/einvoice/buyer-status.service"
import { disputeReceivedInvoice } from "@/lib/billing/einvoice/dispute.service"
import { createSupplierInvoice, extractSupplierInvoice, euroInputToCentsOrNull, findValidatedDuplicates, cancelSupplierInvoice, rejectSupplierInvoice, storeSupplierFile, updateSupplierInvoice, validateSupplierInvoice, SUPPLIER_CATEGORIES } from "@/lib/accounting/c5/supplier-invoice.service"

type Result<T = Record<never, never>> = ({ ok: true } & T) | { ok: false; error: string }
const idSchema = z.string().trim().min(1).max(64)
const toDate = (s: string) => new Date(`${s}T00:00:00.000Z`)

/** Lot PA7 : statuts « approuvée » / « paiement transmis » envoyés au mieux à Super PDP ; ne bloque jamais l'action. */
async function notifyBuyerStatuses(ctx: AccountingContext, supplierInvoiceId: string): Promise<void> {
  try { await syncBuyerStatuses(prisma, ctx, supplierInvoiceId) } catch { console.error("[facture-electronique] statut acheteur non envoye") }
}

async function run<T>(fn: (ctx: AccountingContext) => Promise<{ ok: true; value: T } | { ok: false; error: string }>): Promise<Result<{ value: T }>> {
  try {
    const c = await requireAccountingAdmin()
    const r = await fn({ companyId: c.companyId, userId: c.userId })
    if (!r.ok) return { ok: false, error: r.error }
    revalidatePath("/comptabilite", "layout"); revalidatePath("/factures", "layout")
    return { ok: true, value: r.value }
  } catch (error) {
    if (error instanceof AccountingAccessError) return { ok: false, error: "Accès refusé." }
    if (error instanceof AccountingError) return { ok: false, error: accountingErrorMessage(error.code, error.details) }
    if (error instanceof PostingError) return { ok: false, error: error.message }
    if (error instanceof DocumentIntegrityError) return { ok: false, error: `Pièce ${error.documentNumber} refusée : totaux enregistrés différents du recalcul des lignes.` }
    const message = error instanceof Error ? error.message : ""
    if (/\b(ENTRY_[A-Z_]+|PAYMENT_[A-Z_]+|INVOICE_[A-Z_]+|SUPPLIER_INVOICE_CONFLICT|BANK_MATCH_INVALID|SUPPLIER_PAYMENT_INVALID|DEPOSIT_DEDUCTION_[A-Z_]+|DOCUMENT_SNAPSHOT_[A-Z_]+|PARTIAL_CREDIT_[A-Z_]+|CREDIT_NOTE_INVALID)\b/.test(message)) return { ok: false, error: "Opération refusée par les contrôles d'intégrité." }
    console.error("[comptabilite] action C5 en échec", error instanceof Error ? error.name : "erreur")
    return { ok: false, error: "Erreur serveur, réessayez." }
  }
}

export async function postMissingDocumentsAction(): Promise<Result<{ posted: number; existing: number; errors: { source: string; ref: string; error: string }[] }>> {
  const r = await run(async (ctx) => ({ ok: true as const, value: await postMissingDocuments(prisma, ctx) }))
  return r.ok ? { ok: true, ...r.value } : r
}

export async function declareVatAction(raw: unknown): Promise<Result<{ id: string }>> {
  const p = z.object({ periodStart: isoDateSchema, periodEnd: isoDateSchema, basis: z.enum(["DEBITS", "ENCAISSEMENTS"]) }).strict().safeParse(raw)
  if (!p.success) return { ok: false, error: "Période invalide." }
  const r = await run((ctx) => declareVat(prisma, ctx, toDate(p.data.periodStart), toDate(p.data.periodEnd), p.data.basis))
  return r.ok ? { ok: true, id: r.value.id } : r
}

// ─── Banque ───
export async function previewBankCsvAction(text: unknown): Promise<Result<{ header: string[]; sample: string[][]; mapping: ReturnType<typeof guessBankMapping> }>> {
  const t = z.string().max(2_100_000).safeParse(text)
  if (!t.success) return { ok: false, error: "Fichier invalide." }
  try { await requireAccountingAdmin() } catch { return { ok: false, error: "Accès refusé." } }
  const p = previewCsv(t.data)
  return { ok: true, header: p.header, sample: p.sample, mapping: guessBankMapping(p.header) }
}

/** Tous formats (PDF, photo, Excel, OFX, QIF, CAMT, MT940, CSV) : conversion en CSV canonique + aperçu ; rien n'est enregistré ici. */
export async function convertBankFileAction(form: FormData): Promise<Result<{ kind: BankFileKind; text: string; fileName: string; sourceSha256: string | null; header: string[]; sample: string[][]; mapping: ReturnType<typeof guessBankMapping>; note: string | null; summary: { count: number; debitCents: string; creditCents: string; invalid: number } | null; autoReady: boolean }>> {
  const file = form instanceof FormData ? form.get("file") : null
  if (!(file instanceof File)) return { ok: false, error: "Fichier manquant." }
  if (file.size > MAX_BANK_FILE_BYTES) return { ok: false, error: "Fichier trop volumineux (10 Mo maximum)." }
  let actx: AccountingContext
  try { actx = await requireAccountingAdmin() } catch { return { ok: false, error: "Accès refusé." } }
  try {
    // Accord de l'utilisateur et interrupteur IA de la société : la lecture par l'IA d'un relevé scanné n'a lieu qu'avec les deux.
    const access = await checkAiAccess(prisma, { companyId: actx.companyId, userId: actx.userId })
    const ai = access.ok ? getBankAiReader() : async () => { throw new Error(access.message) }
    const c = await convertBankFile(Buffer.from(await file.arrayBuffer()), { ai })
    const converted = c.sourceSha256 !== null
    const p = previewCsv(c.text, converted ? 300 : 5)
    // Contrôle avant import, tous formats : opérations lisibles avec le mapping deviné, totaux débits / crédits.
    // `autoReady` = le relevé peut être importé sans réglage manuel des colonnes (import groupé).
    const mapping = guessBankMapping(p.header)
    const complete = mapping.amount !== undefined || (mapping.debit !== undefined && mapping.credit !== undefined)
    const parsed = complete ? parseBankCsv("-", c.text, mapping) : null
    let debit = BigInt(0), credit = BigInt(0)
    for (const l of parsed?.lines ?? []) { if (l.amountCents < BigInt(0)) debit += -l.amountCents; else credit += l.amountCents }
    const summary = parsed && parsed.lines.length > 0 ? { count: parsed.lines.length, debitCents: debit.toString(), creditCents: credit.toString(), invalid: parsed.invalid.length } : null
    return { ok: true, kind: c.kind, text: c.text, fileName: (file.name || "relevé").slice(0, 200), sourceSha256: c.sourceSha256, header: p.header, sample: p.sample, mapping, note: c.note, summary, autoReady: summary !== null }
  } catch (error) {
    if (error instanceof BankFileError) return { ok: false, error: error.message }
    console.error("[comptabilite] conversion de relevé en échec", error instanceof Error ? error.name : "erreur")
    return { ok: false, error: "Lecture du fichier impossible." }
  }
}

const mappingSchema = z.object({ date: z.number().int().min(0).max(100), label: z.number().int().min(0).max(100), amount: z.number().int().min(0).max(100).optional(), debit: z.number().int().min(0).max(100).optional(), credit: z.number().int().min(0).max(100).optional(), reference: z.number().int().min(0).max(100).optional(), bankId: z.number().int().min(0).max(100).optional(), headerRows: z.number().int().min(0).max(10) }).strict()

export async function importBankStatementAction(raw: unknown): Promise<Result<{ importId: string; imported: number; duplicates: number; ambiguous: number; collisions: number; invalid: { row: number; error: string }[]; fuelRecorded: number }>> {
  const p = z.object({ text: z.string().max(2_100_000), fileName: z.string().max(200), mapping: mappingSchema, sourceSha256: z.string().regex(/^[0-9a-f]{64}$/).optional() }).strict().safeParse(raw)
  if (!p.success) return { ok: false, error: "Import invalide (mapping ou fichier)." }
  if (p.data.mapping.amount === undefined && (p.data.mapping.debit === undefined || p.data.mapping.credit === undefined)) return { ok: false, error: "Indiquez la colonne montant, ou les colonnes débit et crédit." }
  const r = await run((ctx) => importBankStatement(prisma, ctx, p.data.text, p.data.fileName, p.data.mapping, p.data.sourceSha256))
  if (!r.ok) return r
  // Pleins des cartes d'entreprise reconnues : dépenses « à valider » créées sur le bon camion. Jamais bloquant.
  let fuelRecorded = 0
  if (expenseEnabled() && r.value.imported > 0) {
    try { fuelRecorded = (await autoRecordBankFuel({ auth, db: prisma, execute: (truckId, body, key, deps) => executeExpenseCommand(truckId, body, key, deps) })).created }
    catch (error) { console.error("[bank-fuel] enregistrement automatique impossible", error instanceof Error ? error.name : "unknown") }
  }
  return { ok: true, importId: r.value.importId, imported: r.value.imported, duplicates: r.value.duplicates, ambiguous: r.value.ambiguous, collisions: r.value.collisions, invalid: r.value.invalid, fuelRecorded }
}

// R4 : résolution explicite d'une collision d'identité inter-fichiers (par opération, ou en bloc pour un relevé).
const resolutionSchema = z.enum(["DUPLICATE", "DISTINCT"])
export async function resolveBankCollisionAction(raw: unknown): Promise<Result<{ status: string }>> {
  const p = z.object({ transactionId: idSchema, resolution: resolutionSchema, notes: z.string().trim().max(300).optional() }).strict().safeParse(raw)
  if (!p.success) return { ok: false, error: "Demande invalide." }
  const r = await run((ctx) => resolveBankCollision(prisma, ctx, p.data.transactionId, p.data.resolution, p.data.notes ?? null))
  return r.ok ? { ok: true, status: r.value.status } : r
}
export async function resolveImportCollisionsAction(raw: unknown): Promise<Result<{ resolved: number }>> {
  const p = z.object({ importId: idSchema, resolution: resolutionSchema }).strict().safeParse(raw)
  if (!p.success) return { ok: false, error: "Demande invalide." }
  const r = await run((ctx) => resolveImportCollisions(prisma, ctx, p.data.importId, p.data.resolution))
  return r.ok ? { ok: true, resolved: r.value.resolved } : r
}

export async function autoReconcileAction(): Promise<Result<{ matched: number; unmatched: number; ambiguous: number; errors: { transactionId: string; error: string }[] }>> {
  const r = await run(async (ctx) => ({ ok: true as const, value: await autoReconcile(prisma, ctx) }))
  return r.ok ? { ok: true, ...r.value } : r
}

export async function matchTransactionAction(raw: unknown): Promise<Result<{ status: string }>> {
  const p = z.object({ transactionId: idSchema, invoiceId: idSchema.optional(), supplierInvoiceId: idSchema.optional(), ignore: z.boolean().optional(), notes: z.string().trim().max(300).optional() }).strict().safeParse(raw)
  if (!p.success) return { ok: false, error: "Demande invalide." }
  const r = await run(async (ctx) => {
    const done = await matchTransaction(prisma, ctx, p.data.transactionId, { invoiceId: p.data.invoiceId, supplierInvoiceId: p.data.supplierInvoiceId, ignore: p.data.ignore, notes: p.data.notes ?? null })
    if (done.ok && p.data.supplierInvoiceId && !p.data.ignore) await notifyBuyerStatuses(ctx, p.data.supplierInvoiceId)
    return done
  })
  return r.ok ? { ok: true, status: r.value.status } : r
}

// ─── Factures fournisseurs ───
export async function uploadSupplierFileAction(form: FormData): Promise<Result<{ fileId: string; mime: string; extraction: Record<string, unknown> | null; extractionError: string | null }>> {
  const file = form.get("file")
  if (!(file instanceof File)) return { ok: false, error: "Fichier manquant." }
  if (file.size > 10 * 1024 * 1024) return { ok: false, error: "Fichier trop volumineux (10 Mo maximum)." }
  const data = Buffer.from(await file.arrayBuffer())
  const r = await run(async (ctx) => {
    const stored = await storeSupplierFile(prisma, ctx, data, file.name || "facture")
    if (!stored.ok) return stored
    const ocr = await extractSupplierInvoice(prisma, ctx, stored.value.fileId)
    const extraction = ocr.ok ? { ...ocr.value, totalHTCents: ocr.value.totalHTCents?.toString() ?? null, vatCents: ocr.value.vatCents?.toString() ?? null, totalTTCCents: ocr.value.totalTTCCents?.toString() ?? null, rawText: undefined } : null
    return { ok: true as const, value: { fileId: stored.value.fileId, mime: stored.value.mime, extraction, extractionError: ocr.ok ? null : ocr.error } }
  })
  return r.ok ? { ok: true, ...r.value } : r
}

const supplierFormSchema = z.object({
  supplierName: z.string().trim().min(1, "Fournisseur obligatoire").max(200), siret: z.string().trim().max(20).optional(), number: z.string().trim().min(1, "Numéro obligatoire").max(64),
  date: isoDateSchema, dueDate: z.union([isoDateSchema, z.literal("")]).optional(), totalHT: z.string().trim().max(24), vat: z.string().trim().max(24), totalTTC: z.string().trim().max(24),
  vatRate: z.string().trim().max(6).optional(), category: z.enum(SUPPLIER_CATEGORIES).optional(), expenseAccountId: z.string().trim().max(64).optional(), notes: z.string().trim().max(1000).optional(),
  fileId: z.string().trim().max(64).optional(),
  ocr: z.object({
    supplier: z.string().max(200).nullable().optional(), siret: z.string().max(14).nullable().optional(), invoiceNumber: z.string().max(64).nullable().optional(), date: z.string().max(10).nullable().optional(),
    totalHTCents: z.string().regex(/^-?\d{1,15}$/).nullable().optional(), vatCents: z.string().regex(/^-?\d{1,15}$/).nullable().optional(), totalTTCCents: z.string().regex(/^-?\d{1,15}$/).nullable().optional(),
    vatRateBp: z.number().int().min(0).max(10000).nullable().optional(), category: z.string().max(20).nullable().optional(), amountsAdjusted: z.boolean().optional(), estimated: z.array(z.enum(OCR_ESTIMATED_FIELDS)).max(3).optional(),
    confidence: z.record(z.number().min(0).max(1)).optional(),
  }).strict().nullable().optional(),
}).strict()

function parseSupplierForm(raw: unknown) {
  const p = supplierFormSchema.safeParse(raw)
  if (!p.success) return { ok: false as const, error: p.error.issues[0]?.message ?? "Saisie invalide." }
  const v = p.data
  try {
    const siret = (v.siret ?? "").replace(/\s/g, "")
    return { ok: true as const, value: {
      input: { supplierName: v.supplierName, siret: siret || null, number: v.number, date: toDate(v.date), dueDate: v.dueDate ? toDate(v.dueDate) : null, totalHTCents: parseEuroInputToCents(v.totalHT), vatCents: parseEuroInputToCents(v.vat), totalTTCCents: parseEuroInputToCents(v.totalTTC), vatRateBp: v.vatRate ? parseVatRateToBp(v.vatRate) : null, category: v.category ?? null, expenseAccountId: v.expenseAccountId || null, notes: v.notes || null },
      fileId: v.fileId || null, ocr: v.ocr ?? null,
    } }
  } catch (e) { if (e instanceof MoneyError) return { ok: false as const, error: "Montants ou taux invalides." }; throw e }
}

export async function createSupplierInvoiceAction(raw: unknown): Promise<Result<{ id: string }>> {
  const p = parseSupplierForm(raw)
  if (!p.ok) return p
  const o = p.value.ocr
  const big = (v: string | null | undefined) => (v === null || v === undefined ? null : BigInt(v))
  const ocr: Parameters<typeof createSupplierInvoice>[3]["ocr"] = o ? { supplier: o.supplier ?? null, siret: o.siret ?? null, invoiceNumber: o.invoiceNumber ?? null, date: o.date ?? null, totalHTCents: big(o.totalHTCents), vatCents: big(o.vatCents), totalTTCCents: big(o.totalTTCCents), vatRateBp: o.vatRateBp ?? null, category: o.category ?? null, confidence: o.confidence ?? {}, amountsAdjusted: o.amountsAdjusted === true, rawText: "", estimated: o.estimated ?? [] } : null
  // 29/10/2026 (M2) : création atomique (facture + journal) dans une transaction ; une course sur la même pièce lève LifecycleAbort
  // dans la transaction (ROLLBACK) et devient une erreur explicite ici.
  const r = await run((ctx) => withLifecycleAbort(() => prisma.$transaction((tx) => createSupplierInvoice(tx, ctx, p.value.input, { fileId: p.value.fileId, ocr }))))
  return r.ok ? { ok: true, id: r.value.id } : r
}

export async function updateSupplierInvoiceAction(id: unknown, raw: unknown): Promise<Result> {
  const i = idSchema.safeParse(id); const p = parseSupplierForm(raw)
  if (!i.success) return { ok: false, error: "Facture introuvable." }
  if (!p.ok) return p
  const r = await run((ctx) => updateSupplierInvoice(prisma, ctx, i.data, p.value.input))
  return r.ok ? { ok: true } : r
}

export async function validateSupplierInvoiceAction(id: unknown, confirmedExpenseAccountId?: string): Promise<Result<{ entryId: string }>> {
  const i = idSchema.safeParse(id)
  if (!i.success) return { ok: false, error: "Facture introuvable." }
  const r = await run(async (ctx) => {
    const done = await validateSupplierInvoice(prisma, ctx, i.data, typeof confirmedExpenseAccountId === "string" && confirmedExpenseAccountId.length <= 64 ? confirmedExpenseAccountId : undefined)
    if (done.ok) await notifyBuyerStatuses(ctx, i.data)
    return done
  })
  return r.ok ? { ok: true, entryId: r.value.entryId } : r
}

export async function rejectSupplierInvoiceAction(id: unknown, reason: unknown): Promise<Result> {
  const i = idSchema.safeParse(id)
  if (!i.success) return { ok: false, error: "Facture introuvable." }
  const motive = typeof reason === "string" ? reason.trim().slice(0, 300) : ""
  const r = await run((ctx) => rejectSupplierInvoice(prisma, ctx, i.data, motive || null))
  return r.ok ? { ok: true } : r
}

/** Annulation d'une facture validée (administrateur comptable) : contre-passation tracée, motif obligatoire. */
export async function cancelSupplierInvoiceAction(id: unknown, reason: unknown): Promise<Result> {
  const i = idSchema.safeParse(id)
  if (!i.success) return { ok: false, error: "Facture introuvable." }
  const r = await run((ctx) => cancelSupplierInvoice(prisma, ctx, i.data, typeof reason === "string" ? reason : ""))
  return r.ok ? { ok: true } : r
}

const duplicateProbeSchema = z.object({ number: z.string().trim().min(1).max(100), supplierName: z.string().trim().min(1).max(200),
  siret: z.string().trim().max(20).optional(), totalTTC: z.string().trim().max(24).optional(), excludeId: z.string().trim().min(1).max(64).optional() }).strict()

/**
 * Alerte de saisie (lecture seule, aucune revalidation) : une facture VALIDÉE porte-t-elle déjà ce numéro pour ce fournisseur,
 * ou ce numéro pour le même montant TTC ?
 * Ne bloque rien : le refus reste celui de la validation et de l'index unique.
 */
export async function checkSupplierDuplicateAction(raw: unknown): Promise<{ duplicateOf: string | null }> {
  const p = duplicateProbeSchema.safeParse(raw)
  if (!p.success) return { duplicateOf: null }
  try {
    const c = await requireAccountingAdmin()
    const [hit] = await findValidatedDuplicates(prisma, { companyId: c.companyId }, [{ number: p.data.number, supplierName: p.data.supplierName, siret: p.data.siret || null, totalTTCCents: euroInputToCentsOrNull(p.data.totalTTC) }], p.data.excludeId ? [p.data.excludeId] : [])
    return { duplicateOf: hit }
  } catch { return { duplicateOf: null } }
}

// ─── Lot PA3 : factures reçues par la plateforme agréée Super PDP ───
export async function importSuperPdpInvoicesAction(): Promise<Result<{ message: string; imported: number }>> {
  const r = await run(async (ctx) => {
    const done = await importReceivedInvoices(prisma, ctx)
    return done.ok ? { ok: true as const, value: { message: importSummary(done.value), imported: done.value.imported } } : done
  })
  return r.ok ? { ok: true, ...r.value } : r
}

// ─── Lot PA6 : refus d'une facture reçue, transmis au fournisseur par Super PDP ───
export async function refuseSuperPdpInvoiceAction(id: unknown, reason: unknown): Promise<Result<{ already: boolean }>> {
  const i = idSchema.safeParse(id)
  if (!i.success) return { ok: false, error: "Facture introuvable." }
  const r = await run(async (ctx) => {
    const done = await refuseReceivedInvoice(prisma, ctx, i.data, reason)
    return done.ok ? { ok: true as const, value: { already: done.already } } : done
  })
  return r.ok ? { ok: true, already: r.value.already } : r
}

// ─── Lot PA8 : litige signalé au fournisseur par Super PDP ───
export async function disputeSuperPdpInvoiceAction(id: unknown, reason: unknown): Promise<Result<{ already: boolean }>> {
  const i = idSchema.safeParse(id)
  if (!i.success) return { ok: false, error: "Facture introuvable." }
  const r = await run(async (ctx) => {
    const done = await disputeReceivedInvoice(prisma, ctx, i.data, reason)
    return done.ok ? { ok: true as const, value: { already: done.already } } : done
  })
  return r.ok ? { ok: true, already: r.value.already } : r
}
