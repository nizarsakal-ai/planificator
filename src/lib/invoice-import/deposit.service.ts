// SPEC-INVOICE-IMPORT-001 §12 — dépôt délégué de factures clients : un employé habilité dépose des PDF et corrige SES lignes ;
// la validation de l'import reste à l'administrateur (aucune fonction de validation ici). Chaque opération vérifie d'abord que le
// lot appartient au déposant (`createdById`) et à sa société de session, puis délègue au service d'import existant.
// La vue ne restitue que les lignes du déposant : aucune anomalie tirée de l'état de la société (doublon, conflit, client connu).
import type { PrismaClient } from "@prisma/client"
import type { LifecycleResult } from "@/lib/billing/quotes/quote-lifecycle.core"
import { sniffMime } from "@/lib/accounting/c5/ocr-provider"
import type { DepositContext } from "./deposit-access"
import { addFileToBatch, cancelBatch, createBatch, getBatchView, getImportedFile, updateBatchRows, type AddFileDeps, type AddFileResult, type RowPatch } from "./import.service"
import type { AnomalyCode, BatchSummary, ImportRowKind } from "./types"

type Db = PrismaClient
/** Plafond de pièces d'un dépôt délégué (bien en deçà de celui d'un import administrateur : borne aussi les lectures OCR). */
export const MAX_DEPOSIT_FILES = 50
export const DEPOSIT_ERRORS = {
  notFound: "Dépôt introuvable.",
  fileType: "Seuls les PDF et les photos (JPEG, PNG, WebP) sont acceptés.",
} as const
/** Anomalies propres à la ligne, montrables au déposant. Tout ce qui révèle l'état de la société reste à l'administrateur. */
const OWN_ROW_ANOMALIES: ReadonlySet<AnomalyCode> = new Set<AnomalyCode>(["NUMBER_MISSING", "DATE_MISSING", "AMOUNTS_MISSING", "AMOUNTS_INCONSISTENT", "DUPLICATE_IN_BATCH", "SUPPLIER_DOCUMENT", "EXTRACTION_INCOMPLETE"])

export interface DepositRow {
  id: string; fileId: string | null; fileName: string | null; kind: ImportRowKind; number: string; clientName: string
  issueDate: string | null; dueDate: string | null; htCents: string | null; vatCents: string | null; ttcCents: string | null
  excluded: boolean; notes: string[]
}
export interface DepositView { id: string; status: "PREVIEW" | "COMMITTED" | "CANCELLED"; version: number; createdAt: Date; rows: DepositRow[]; summary: BatchSummary | null }
export interface DepositListItem { id: string; status: string; createdAt: Date; committedAt: Date | null }
/** Corrections permises au déposant : jamais le rattachement à un client, un chantier, ni une décision de conflit. */
export interface DepositRowPatch {
  id: string; kind?: "INVOICE" | "CREDIT_NOTE"; number?: string; clientName?: string
  issueDate?: string | null; dueDate?: string | null; htCents?: string | null; vatCents?: string | null; ttcCents?: string | null; excluded?: boolean
}

/** Le lot est-il un dépôt de ce compte, dans sa société ? (`createdById` est immuable : aucune course possible.) */
async function owns(db: Db, ctx: DepositContext, batchId: string): Promise<boolean> {
  if (!batchId || batchId.length > 64) return false
  return (await db.invoiceImportBatch.count({ where: { id: batchId, companyId: ctx.companyId, createdById: ctx.userId, sourceSystem: "PDF" } })) === 1
}

export function createDeposit(db: Db, ctx: DepositContext): Promise<{ id: string }> {
  return createBatch(db, ctx, { sourceSystem: "PDF", sourceLabel: null })
}

export async function listDeposits(db: Db, ctx: DepositContext): Promise<DepositListItem[]> {
  return db.invoiceImportBatch.findMany({
    where: { companyId: ctx.companyId, createdById: ctx.userId, sourceSystem: "PDF" }, orderBy: { createdAt: "desc" }, take: 20,
    select: { id: true, status: true, createdAt: true, committedAt: true },
  })
}

/** Une pièce par appel. PDF et images seulement : ni export tabulaire ni archive (leur aperçu demande l'écran administrateur). */
export async function addDepositFile(db: Db, ctx: DepositContext, batchId: string, file: { name: string; data: Buffer }, deps: AddFileDeps = {}): Promise<LifecycleResult<AddFileResult>> {
  if (!(await owns(db, ctx, batchId))) return { ok: false, error: DEPOSIT_ERRORS.notFound }
  if (!sniffMime(file.data)) return { ok: false, error: DEPOSIT_ERRORS.fileType }
  return addFileToBatch(db, ctx, batchId, file, { ...deps, maxFiles: Math.min(deps.maxFiles ?? MAX_DEPOSIT_FILES, MAX_DEPOSIT_FILES) })
}

export async function getDepositView(db: Db, ctx: DepositContext, batchId: string): Promise<DepositView | null> {
  if (!(await owns(db, ctx, batchId))) return null
  const view = await getBatchView(db, ctx, batchId)
  if (!view) return null
  const status = view.status === "COMMITTED" || view.status === "CANCELLED" ? view.status : "PREVIEW"
  return {
    id: view.id, status, version: view.version, createdAt: view.createdAt, summary: status === "COMMITTED" ? view.summary : null,
    rows: view.analyzed.map(({ row: r, anomalies }) => ({
      id: r.id, fileId: r.fileId, fileName: r.fileName, kind: r.kind, number: r.number, clientName: r.clientName,
      issueDate: r.issueDate, dueDate: r.dueDate, htCents: r.htCents, vatCents: r.vatCents, ttcCents: r.ttcCents, excluded: r.excluded,
      notes: anomalies.filter((a) => OWN_ROW_ANOMALIES.has(a.code)).map((a) => a.message),
    })),
  }
}

export async function updateDepositRows(db: Db, ctx: DepositContext, batchId: string, version: number, patches: DepositRowPatch[]): Promise<LifecycleResult> {
  if (!(await owns(db, ctx, batchId))) return { ok: false, error: DEPOSIT_ERRORS.notFound }
  // Recopie champ par champ : aucune clé hors de la liste permise n'atteint le service d'import, quel que soit l'appelant ;
  // la nature ne peut devenir que facture ou avoir client (jamais « fournisseur », qui sortirait la pièce de l'import).
  const safe: RowPatch[] = patches.map((p) => ({
    id: p.id, kind: p.kind === "INVOICE" || p.kind === "CREDIT_NOTE" ? p.kind : undefined, number: p.number, clientName: p.clientName, issueDate: p.issueDate, dueDate: p.dueDate,
    htCents: p.htCents, vatCents: p.vatCents, ttcCents: p.ttcCents, excluded: p.excluded,
  }))
  return updateBatchRows(db, ctx, batchId, version, safe)
}

export async function cancelDeposit(db: Db, ctx: DepositContext, batchId: string): Promise<LifecycleResult> {
  if (!(await owns(db, ctx, batchId))) return { ok: false, error: DEPOSIT_ERRORS.notFound }
  return cancelBatch(db, ctx, batchId)
}

/** Pièce d'un dépôt encore en attente — celles du déposant seulement ; plus aucune lecture une fois le dépôt validé ou annulé. */
export async function getDepositFile(db: Db, ctx: DepositContext, batchId: string, fileId: string): Promise<{ data: Buffer; mime: string; originalName: string } | null> {
  if (!fileId || fileId.length > 64 || !(await owns(db, ctx, batchId))) return null
  return getImportedFile(db, ctx.companyId, { batchId, fileId })
}
