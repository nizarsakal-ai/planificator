// ═══════════════════════════════════════════════════════════════════════════
// Factures fournisseurs (SPEC-BILLING-C5 §3.6) : téléversement sûr (signature binaire, taille, sha256), extraction OCR via
// interface injectable, saisie/correction, validation transactionnelle idempotente (fournisseur par SIRET, écriture d'achat).
// Contexte = requireAccountingAdmin (société de session).
// ═══════════════════════════════════════════════════════════════════════════
import { readReceivedEInvoice } from "@/lib/billing/einvoice/facturx-read"
import { checkAiAccess } from "@/lib/ai/ai-access"
import { createHash } from "node:crypto"
import { Prisma, type PrismaClient } from "@prisma/client"
import type { AccountingContext } from "@/lib/accounting/engine/posting"
import { runAccountingTransaction } from "@/lib/accounting/engine/transaction"
import { ensureBaseReferential } from "@/lib/accounting/engine/setup"
import type { LifecycleResult } from "@/lib/billing/quotes/quote-lifecycle.core"
import { LifecycleAbort, withLifecycleAbort } from "@/lib/billing/lifecycle-abort"
import { parseEuroInputToCents } from "@/lib/billing/money"
import { MAX_OCR_FILE_BYTES, OcrError, getOcrProvider, sniffMime, type OcrExtraction, type OcrExtractOptions } from "./ocr-provider"
import { createSireneLookup, describeSireneDecision, enrichSupplierExtraction, isSireneLookupEnabled } from "./ocr-enrichment"
import { postSupplierInvoiceEntry, reverseSupplierInvoiceEntry } from "./postings"
import { serverNow } from "@/lib/billing/clock"
import { supplierAmountsCoherent } from "./supplier-amounts"

type Db = PrismaClient
type Tx = Prisma.TransactionClient
import { SUPPLIER_CATEGORIES, CATEGORY_ACCOUNT } from "./supplier-classification"
export { SUPPLIER_CATEGORIES, CATEGORY_ACCOUNT } from "./supplier-classification"
export const CATEGORY_LABEL: Record<string, string> = { marchandises: "Marchandises", services: "Prestations", location: "Locations", deplacement: "Déplacements", honoraires: "Honoraires", entretien: "Entretien", carburant: "Carburant", peage: "Péage", restauration: "Restauration", autre: "Autre" }

export const SUPPLIER_ERRORS = {
  fileType: "Fichier refusé : seuls JPEG, PNG, WebP et PDF sont acceptés (type vérifié par signature).",
  fileSize: "Fichier trop volumineux (10 Mo maximum).",
  duplicateFile: "Ce fichier a déjà été importé.",
  duplicateSubmission: "Ce fichier a déjà été soumis.",
  notFound: "Facture fournisseur introuvable.",
  notPending: "Seule une facture en attente peut être modifiée ou validée.",
  amounts: "Montants incohérents : HT + TVA doit être égal au TTC (écart d'arrondi toléré : 2 centimes).",
  number: "Numéro de facture obligatoire.",
  supplier: "Nom du fournisseur obligatoire.",
  duplicateNumber: "Une facture validée porte déjà ce numéro pour ce fournisseur.",
  notValidated: "Seule une facture validée peut être annulée.",
  cancelReason: "Motif d'annulation obligatoire (3 caractères minimum).",
  cancelPaid: "Annulation refusée : cette facture est réglée ou rapprochée d'une opération bancaire. Annulez d'abord le rapprochement.",
  cancelLinked: "Annulation refusée : cette facture est liée à une réception de stock ou à un contrat de location de matériel.",
  cancelAllocated: "Annulation refusée : cette facture porte une imputation chantier active. Retirez d'abord l'imputation.",
  cancelVatDeclared: "Annulation refusée : la TVA de cette facture figure dans une période déjà déclarée. La régularisation relève de l'expert-comptable.",
  duplicateDocument: "Doublon : une facture validée porte déjà ce numéro pour le même montant TTC. Rejetez cette pièce, ou corrigez son numéro s'il s'agit bien d'un autre document.",
} as const

export interface UploadResult { fileId: string; mime: string; size: number; sha256: string; duplicate: boolean }

/** P2002 dont la cible est exactement la contrainte unique donnée (ordre indifférent) ; tout autre cas ⇒ faux (l'erreur doit remonter). */
export function isUniqueViolationOn(error: unknown, columns: readonly string[]): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") return false
  const target = (error.meta as { target?: unknown } | undefined)?.target
  return Array.isArray(target) && target.length === columns.length && columns.every((c) => target.includes(c))
}

/** Fichier déjà stocké pour (société, sha256) : réutilisable s'il n'est rattaché à aucune facture active (non REJETÉE), sinon doublon. */
async function reuseStoredFile(db: Pick<Db, "supplierInvoiceFile">, ctx: AccountingContext, sha256: string, mime: string, size: number): Promise<LifecycleResult<UploadResult> | null> {
  const existing = await db.supplierInvoiceFile.findFirst({ where: { companyId: ctx.companyId, sha256 }, select: { id: true, invoices: { where: { status: { not: "REJECTED" } }, select: { id: true }, take: 1 } } })
  if (!existing) return null
  // Fichier déjà stocké mais jamais rattaché (formulaire abandonné) ou rattaché seulement à une facture REJETÉE : réutilisé ;
  // rattaché à une facture en cours/validée : doublon refusé (audit R3, #8).
  return existing.invoices.length ? { ok: false, error: SUPPLIER_ERRORS.duplicateFile } : { ok: true, value: { fileId: existing.id, mime, size, sha256, duplicate: true } }
}

/**
 * Stocke le fichier (signature binaire, taille, empreinte) ; doublon ⇒ refus.
 * Correction M1 (29/10/2026) : deux imports simultanés du même fichier étaient arbitrés par l'UNIQUE (companyId, sha256) mais le
 * perdant recevait une erreur Prisma brute ; il relit désormais la ligne gagnante et applique la même règle (réutilisation ou doublon
 * explicite). À appeler HORS transaction interactive (comme les deux actions existantes) : P2002 y rendrait la transaction inutilisable.
 */
export async function storeSupplierFile(db: Db, ctx: AccountingContext, data: Buffer, originalName: string): Promise<LifecycleResult<UploadResult>> {
  if (data.length === 0 || data.length > MAX_OCR_FILE_BYTES) return { ok: false, error: SUPPLIER_ERRORS.fileSize }
  const mime = sniffMime(data)
  if (!mime) return { ok: false, error: SUPPLIER_ERRORS.fileType }
  const sha256 = createHash("sha256").update(data).digest("hex")
  const reused = await reuseStoredFile(db, ctx, sha256, mime, data.length)
  if (reused) return reused
  try {
    const f = await db.supplierInvoiceFile.create({ data: { companyId: ctx.companyId, sha256, mime, size: data.length, data, originalName: originalName.slice(0, 200) }, select: { id: true } })
    return { ok: true, value: { fileId: f.id, mime, size: data.length, sha256, duplicate: false } }
  } catch (error) {
    if (!isUniqueViolationOn(error, ["companyId", "sha256"])) throw error
    // Course : un import concurrent a gagné ; relecture hors transaction, même règle que ci-dessus.
    const winner = await reuseStoredFile(db, ctx, sha256, mime, data.length)
    if (!winner) throw new Error("SUPPLIER_FILE_INCONSISTENT: contrainte (companyId, sha256) violée mais fichier gagnant introuvable", { cause: error }) // fail-closed, jamais masqué
    return winner
  }
}

export interface SupplierInvoiceInput {
  supplierName: string; siret: string | null; number: string; date: Date; dueDate: Date | null
  totalHTCents: bigint; vatCents: bigint; totalTTCCents: bigint; vatRateBp: number | null; category: string | null; expenseAccountId: string | null; notes: string | null
}

function validateInput(i: SupplierInvoiceInput): string | null {
  if (!i.supplierName.trim()) return SUPPLIER_ERRORS.supplier
  if (!i.number.trim()) return SUPPLIER_ERRORS.number
  // Écart d'arrondi (≤ 2 c) accepté : la pièce est enregistrée telle qu'imprimée, le TTC sert au rapprochement bancaire.
  if (!supplierAmountsCoherent(i.totalHTCents, i.vatCents, i.totalTTCCents)) return SUPPLIER_ERRORS.amounts
  if (i.siret && !/^\d{14}$/.test(i.siret)) return "SIRET invalide (14 chiffres)."
  if (i.category && !(SUPPLIER_CATEGORIES as readonly string[]).includes(i.category)) return "Catégorie inconnue."
  return null
}

/** Crée une facture fournisseur en attente (après téléversement + OCR éventuel, ou saisie manuelle). */
export async function createSupplierInvoice(db: Pick<Db, "supplierInvoiceFile" | "accountingAccount" | "supplierInvoice" | "historyLog">, ctx: AccountingContext, input: SupplierInvoiceInput, extra: { fileId: string | null; ocr: OcrExtraction | null }): Promise<LifecycleResult<{ id: string }>> {
  const err = validateInput(input)
  if (err) return { ok: false, error: err }
  if (extra.fileId) {
    const f = await db.supplierInvoiceFile.findFirst({ where: { id: extra.fileId, companyId: ctx.companyId }, select: { id: true } })
    if (!f) return { ok: false, error: "Fichier introuvable." }
    // Correction M2 (29/10/2026) : une pièce ne se rattache qu'à UNE facture active (non REJETÉE) de la société, par tout chemin
    // (admin comme intake). Pré-contrôle explicite ; le filet en base est l'index unique partiel
    // supplier_invoices_one_active_per_file_key (migration candidate), traduit ci-dessous hors transaction.
    const active = await db.supplierInvoice.findFirst({ where: { companyId: ctx.companyId, fileId: extra.fileId, status: { not: "REJECTED" } }, select: { id: true } })
    if (active) return { ok: false, error: SUPPLIER_ERRORS.duplicateSubmission }
  }
  if (input.expenseAccountId) {
    const a = await db.accountingAccount.findFirst({ where: { id: input.expenseAccountId, companyId: ctx.companyId, active: true }, select: { id: true } })
    if (!a) return { ok: false, error: "Compte de charge introuvable." }
  }
  let created: { id: string }
  try {
    created = await db.supplierInvoice.create({
      data: {
        companyId: ctx.companyId, supplierName: input.supplierName.trim().slice(0, 200), siret: input.siret, number: input.number.trim().slice(0, 64), date: input.date, dueDate: input.dueDate,
        totalHTCents: input.totalHTCents, vatCents: input.vatCents, totalTTCCents: input.totalTTCCents, vatRateBp: input.vatRateBp, category: input.category, expenseAccountId: input.expenseAccountId,
        notes: input.notes, status: "PENDING", fileId: extra.fileId, createdById: ctx.userId,
        ocrProvider: extra.ocr ? "ocr" : null,
        ocrRaw: extra.ocr ? { supplier: extra.ocr.supplier, siret: extra.ocr.siret, invoiceNumber: extra.ocr.invoiceNumber, date: extra.ocr.date, totalHTCents: extra.ocr.totalHTCents?.toString() ?? null, vatCents: extra.ocr.vatCents?.toString() ?? null, totalTTCCents: extra.ocr.totalTTCCents?.toString() ?? null, vatRateBp: extra.ocr.vatRateBp, category: extra.ocr.category, amountsAdjusted: extra.ocr.amountsAdjusted, ...(extra.ocr.estimated?.length ? { estimated: extra.ocr.estimated } : {}) } : undefined,
        ocrConfidence: extra.ocr ? extra.ocr.confidence : undefined,
      },
      select: { id: true },
    })
  } catch (error) {
    // M2 : course entre deux créations sur la même pièce ⇒ l'index partiel supplier_invoices_one_active_per_file_key arbitre.
    // Exception TYPÉE (revue Codex) : `createSupplierInvoice` s'exécute dans une transaction (intake Serializable, action admin) ; après
    // un P2002 la transaction PostgreSQL est avortée, on ne « retourne » donc pas un résultat — on lève LifecycleAbort, converti en
    // { ok: false } par `withLifecycleAbort` HORS de la transaction (ROLLBACK complet, facture + journal atomiques).
    if (isUniqueViolationOn(error, ["companyId", "fileId"])) throw new LifecycleAbort(SUPPLIER_ERRORS.duplicateSubmission)
    throw error
  }
  await db.historyLog.create({ data: { companyId: ctx.companyId, actorId: ctx.userId, action: "CREATED", entityType: "SupplierInvoice", entityId: created.id, detail: `Facture fournisseur ${input.number} (${input.supplierName}) enregistrée en attente` } })
  return { ok: true, value: created }
}

export async function updateSupplierInvoice(db: Db, ctx: AccountingContext, id: string, input: SupplierInvoiceInput, authorOnly = false): Promise<LifecycleResult> {
  const err = validateInput(input)
  if (err) return { ok: false, error: err }
  if (input.expenseAccountId) {
    const a = await db.accountingAccount.findFirst({ where: { id: input.expenseAccountId, companyId: ctx.companyId, active: true }, select: { id: true } })
    if (!a) return { ok: false, error: "Compte de charge introuvable." }
  }
  const u = await db.supplierInvoice.updateMany({
    where: { id, companyId: ctx.companyId, status: "PENDING", ...(authorOnly ? { createdById: ctx.userId } : {}) },
    data: { supplierName: input.supplierName.trim().slice(0, 200), siret: input.siret, number: input.number.trim().slice(0, 64), date: input.date, dueDate: input.dueDate, totalHTCents: input.totalHTCents, vatCents: input.vatCents, totalTTCCents: input.totalTTCCents, vatRateBp: input.vatRateBp, category: input.category, expenseAccountId: input.expenseAccountId, notes: input.notes },
  })
  if (u.count !== 1) return { ok: false, error: (await db.supplierInvoice.findFirst({ where: { id, companyId: ctx.companyId, ...(authorOnly ? { createdById: ctx.userId } : {}) }, select: { id: true } })) ? SUPPLIER_ERRORS.notPending : SUPPLIER_ERRORS.notFound }
  return { ok: true, value: undefined }
}

/** Extraction OCR d'un fichier stocké (interface injectable ; désactivée ⇒ erreur explicite, saisie manuelle). */
export async function extractSupplierInvoice(db: Db, ctx: AccountingContext, fileId: string, opts?: OcrExtractOptions): Promise<LifecycleResult<OcrExtraction>> {
  const f = await db.supplierInvoiceFile.findFirst({ where: { id: fileId, companyId: ctx.companyId }, select: { data: true, mime: true } })
  if (!f) return { ok: false, error: "Fichier introuvable." }
  // Lot FX2 : facture électronique reçue (PDF Factur-X / ZUGFeRD) ⇒ données exactes du XML joint, sans envoi à la lecture
  // automatique. La lecture des lignes d'un achat importé (consigne complémentaire) garde le parcours habituel.
  if (!opts?.extraPrompt && f.mime === "application/pdf") {
    const received = await readReceivedEInvoice({ data: new Uint8Array(f.data), mime: f.mime })
    if (received) { console.info("[facture-electronique] lecture=xml-joint"); return { ok: true, value: { ...received.extraction, source: "EINVOICE" } } }
  }
  // Accord de l'utilisateur et interrupteur IA de la société, avant d'envoyer le document à la lecture automatique.
  // Si la lecture automatique est coupée de toute façon, rien n'est envoyé : c'est son propre message qui s'affiche.
  const provider = getOcrProvider()
  if (provider.name !== "disabled") {
    const access = await checkAiAccess(db, { companyId: ctx.companyId, userId: ctx.userId })
    if (!access.ok) return { ok: false, error: access.message }
  }
  try {
    const r = await provider.extract({ data: Buffer.from(f.data), mime: f.mime }, opts)
    // Compléments après lecture (TVA d'un ticket TTC seul, SIRET par l'annuaire) : propositions signalées, jamais une validation.
    const sireneEnabled = isSireneLookupEnabled()
    console.info(`[sirene] recherche=${describeSireneDecision(r, sireneEnabled)}`)
    return { ok: true, value: await enrichSupplierExtraction(r, sireneEnabled ? createSireneLookup() : null) }
  } catch (e) {
    if (e instanceof OcrError) { console.info(`[ocr-fournisseur] echec code=${e.code}`); return { ok: false, error: e.message } }
    throw e
  }
}

/**
 * Validation (transaction comptable rejouable, ADMIN revérifié sous verrou par le moteur) : fournisseur créé ou associé par
 * SIRET (sinon nom exact), compte de charge choisi/déduit de la catégorie, statut VALIDATED, écriture d'achat (idempotente).
 * Validation humaine explicite : l'OCR et ses suggestions ne valent pas approbation.
 * L'action authentifiée « Valider et comptabiliser » confirme la revue des montants,
 * de la catégorie et du compte (C5Actions). Pour la restauration, le compte confirmé
 * doit correspondre au compte courant sous verrou ; une confirmation périmée est refusée.
 * L'appelant autorisé reste responsable de la sincérité de sa confirmation.
 * Idempotent : une facture déjà validée renvoie son écriture.
 */
export async function validateSupplierInvoice(db: Db, ctx: AccountingContext, id: string, confirmedExpenseAccountId?: string): Promise<LifecycleResult<{ entryId: string; supplierId: string }>> {
  // Mandat §2.6 (même classe que P1-06) : un refus survenant APRÈS la première écriture (fournisseur créé/associé) lève
  // LifecycleAbort ⇒ ROLLBACK complet, au lieu d'un résultat d'échec qui laisserait committer le fournisseur.
  return withLifecycleAbort(() => runAccountingTransaction(db, async (tx) => {
    await tx.$queryRaw`SELECT 1 FROM "supplier_invoices" WHERE "id" = ${id} AND "companyId" = ${ctx.companyId} FOR UPDATE`
    const s = await tx.supplierInvoice.findFirst({ where: { id, companyId: ctx.companyId } })
    if (!s) return { ok: false as const, error: SUPPLIER_ERRORS.notFound }
    if (s.status === "VALIDATED" && s.supplierId) {
      const e = await postSupplierInvoiceEntry(tx, ctx, s.id)
      return { ok: true as const, value: { entryId: e.entryId, supplierId: s.supplierId } }
    }
    if (s.status !== "PENDING") return { ok: false as const, error: SUPPLIER_ERRORS.notPending }
    // La nature du repas ne détermine pas son imputation : choix humain obligatoire.
    if (s.category === "restauration" && (!s.expenseAccountId || confirmedExpenseAccountId !== s.expenseAccountId)) return { ok: false as const, error: "Restauration : choisissez et confirmez un compte de charge avant de comptabiliser." }
    const supplier = await findOrCreateSupplier(tx, ctx, { name: s.supplierName, siret: s.siret })
    const dup = await tx.supplierInvoice.findFirst({ where: { companyId: ctx.companyId, supplierId: supplier.id, number: s.number, status: "VALIDATED", id: { not: s.id } }, select: { id: true } })
    if (dup) throw new LifecycleAbort(SUPPLIER_ERRORS.duplicateNumber)
    // Même pièce saisie deux fois sous deux libellés de fournisseur (retour 04/12/2026, péage 5,20 € validé deux fois) : le
    // contrôle par fournisseur ne la voit pas. Verrou par (société, numéro normalisé) : deux validations simultanées du même
    // document sont mises en file, la seconde est refusée.
    const key = normalizeInvoiceNumber(s.number)
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('supplier-invoice-number'), hashtext(${`${ctx.companyId}|${key}`}))`
    const sameAmount = await tx.supplierInvoice.findMany({
      where: { companyId: ctx.companyId, status: "VALIDATED", totalTTCCents: s.totalTTCCents, id: { not: s.id } },
      select: { id: true, number: true, supplierName: true, siret: true, totalTTCCents: true, supplier: { select: { name: true, siret: true } } },
      orderBy: { validatedAt: "desc" }, take: 500,
    })
    const probe: DuplicateProbe = { number: s.number, supplierName: s.supplierName, siret: s.siret, totalTTCCents: s.totalTTCCents }
    if (sameAmount.some(c => isSameInvoice(probe, c))) throw new LifecycleAbort(SUPPLIER_ERRORS.duplicateDocument)
    let expenseAccountId = s.expenseAccountId ?? supplier.defaultExpenseAccountId
    if (!expenseAccountId) {
      const number = CATEGORY_ACCOUNT[s.category ?? "autre"] ?? "606000"
      await ensureBaseReferential(tx, ctx)
      const acc = await tx.accountingAccount.findFirst({ where: { companyId: ctx.companyId, number, active: true }, select: { id: true } })
      if (!acc) throw new LifecycleAbort(`Compte de charge ${number} absent ou inactif : choisissez un compte.`)
      expenseAccountId = acc.id
    }
    // Audit A4 (même famille que R2) : l'unicité « une facture validée par (fournisseur, numéro) » est garantie en base (index partiel) ;
    // deux validations concurrentes du même document ⇒ la seconde est refusée (ROLLBACK), jamais deux charges/TVA déductibles.
    const u = await tx.supplierInvoice.updateMany({ where: { id: s.id, companyId: ctx.companyId, status: "PENDING" }, data: { status: "VALIDATED", supplierId: supplier.id, expenseAccountId, validatedAt: new Date(), validatedById: ctx.userId } })
      .catch((e: { code?: string }) => { if (e.code === "P2002") throw new LifecycleAbort(SUPPLIER_ERRORS.duplicateNumber); throw e })
    if (u.count !== 1) throw new Error("SUPPLIER_INVOICE_CONFLICT")
    const e = await postSupplierInvoiceEntry(tx, ctx, s.id)
    await tx.historyLog.create({ data: { companyId: ctx.companyId, actorId: ctx.userId, action: "STATUS_CHANGED", entityType: "SupplierInvoice", entityId: s.id, detail: `Facture fournisseur ${s.number} validée (${supplier.name}) — écriture ${e.entryId}`, oldValue: { status: "PENDING" }, newValue: { status: "VALIDATED", supplierId: supplier.id, entryId: e.entryId } } })
    return { ok: true as const, value: { entryId: e.entryId, supplierId: supplier.id } }
  }))
}

export async function rejectSupplierInvoice(db: Db, ctx: AccountingContext, id: string, reason: string | null): Promise<LifecycleResult> {
  const u = await db.supplierInvoice.updateMany({ where: { id, companyId: ctx.companyId, status: "PENDING" }, data: { status: "REJECTED", notes: reason ? `Rejet : ${reason}` : undefined } })
  if (u.count !== 1) return { ok: false, error: SUPPLIER_ERRORS.notPending }
  await db.historyLog.create({ data: { companyId: ctx.companyId, actorId: ctx.userId, action: "STATUS_CHANGED", entityType: "SupplierInvoice", entityId: id, detail: `Facture fournisseur rejetée${reason ? ` — ${reason}` : ""}` } })
  return { ok: true, value: undefined }
}

/**
 * Annulation d'une facture VALIDÉE (retour 04/12/2026 : doublon validé à tort). Rien n'est supprimé : la pièce passe à REJECTED en
 * gardant sa date de validation (c'est ce qui la distingue d'un rejet avant validation), son écriture d'achat est contre-passée
 * au jour de l'annulation, et le motif est tracé. Refus tant qu'un autre module s'appuie sur la pièce (règlement, stock, location,
 * chantier) ou que sa TVA est déjà déclarée : une déclaration figée n'est jamais réécrite.
 */
export async function cancelSupplierInvoice(db: Db, ctx: AccountingContext, id: string, reason: string): Promise<LifecycleResult<{ reversalEntryId: string | null }>> {
  const motive = reason.trim().replace(/\s+/g, " ").slice(0, 300)
  if (motive.length < 3) return { ok: false, error: SUPPLIER_ERRORS.cancelReason }
  return withLifecycleAbort(() => runAccountingTransaction(db, async (tx) => {
    await tx.$queryRaw`SELECT 1 FROM "supplier_invoices" WHERE "id" = ${id} AND "companyId" = ${ctx.companyId} FOR UPDATE`
    const s = await tx.supplierInvoice.findFirst({
      where: { id, companyId: ctx.companyId },
      select: { id: true, number: true, supplierName: true, status: true, date: true, paidAt: true, notes: true, _count: { select: { bankTransactions: true, goodsReceipts: true, equipmentRentals: true, worksiteAllocations: { where: { cancelledAt: null } } } } },
    })
    if (!s) return { ok: false as const, error: SUPPLIER_ERRORS.notFound }
    if (s.status !== "VALIDATED") return { ok: false as const, error: SUPPLIER_ERRORS.notValidated }
    if (s.paidAt || s._count.bankTransactions > 0) return { ok: false as const, error: SUPPLIER_ERRORS.cancelPaid }
    if (s._count.goodsReceipts > 0 || s._count.equipmentRentals > 0) return { ok: false as const, error: SUPPLIER_ERRORS.cancelLinked }
    if (s._count.worksiteAllocations > 0) return { ok: false as const, error: SUPPLIER_ERRORS.cancelAllocated }
    const declared = await tx.vatDeclaration.findFirst({ where: { companyId: ctx.companyId, status: "DECLARED", periodStart: { lte: s.date }, periodEnd: { gte: s.date } }, select: { id: true } })
    if (declared) return { ok: false as const, error: SUPPLIER_ERRORS.cancelVatDeclared }
    const note = `Annulation : ${motive}`
    const u = await tx.supplierInvoice.updateMany({ where: { id: s.id, companyId: ctx.companyId, status: "VALIDATED" }, data: { status: "REJECTED", notes: s.notes ? `${s.notes}\n${note}` : note } })
    if (u.count !== 1) throw new Error("SUPPLIER_INVOICE_CONFLICT")
    // Exercice du jour fermé ou absent ⇒ PostingError ⇒ ROLLBACK complet : jamais une pièce annulée sans sa contre-passation.
    const reversal = await reverseSupplierInvoiceEntry(tx, ctx, s.id, serverNow())
    await tx.historyLog.create({ data: { companyId: ctx.companyId, actorId: ctx.userId, action: "STATUS_CHANGED", entityType: "SupplierInvoice", entityId: s.id, detail: `Facture fournisseur ${s.number} annulée (${s.supplierName}) — ${motive}${reversal ? ` — contre-passation ${reversal.entryId}` : ""}`, oldValue: { status: "VALIDATED" }, newValue: { status: "REJECTED", cancelled: true, reason: motive, reversalEntryId: reversal?.entryId ?? null } } })
    return { ok: true as const, value: { reversalEntryId: reversal?.entryId ?? null } }
  }))
}

/** Pièce annulée après validation (et non rejetée avant) : REJECTED avec une date de validation. */
export function isCancelledSupplierInvoice(row: { status: string; validatedAt: Date | null }): boolean {
  return row.status === "REJECTED" && row.validatedAt !== null
}

/** Fournisseur par SIRET (unique par société), sinon par nom exact (insensible à la casse), sinon création. */
export async function findOrCreateSupplier(tx: Tx, ctx: AccountingContext, input: { name: string; siret: string | null }): Promise<{ id: string; name: string; defaultExpenseAccountId: string | null }> {
  const name = input.name.trim().slice(0, 200)
  if (input.siret) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('supplier-siret'), hashtext(${`${ctx.companyId}|${input.siret}`}))`
    const bySiret = await tx.supplier.findFirst({ where: { companyId: ctx.companyId, siret: input.siret }, select: { id: true, name: true, defaultExpenseAccountId: true } })
    if (bySiret) return bySiret
  }
  // Audit A4 : sans SIRET, la recherche par nom puis la création sont sérialisées par nom (sinon deux fournisseurs homonymes
  // créés simultanément, et le contrôle de doublon par fournisseur ne se rencontre jamais).
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('supplier-name'), hashtext(${`${ctx.companyId}|${name.toLowerCase()}`}))`
  const byName = await tx.supplier.findFirst({ where: { companyId: ctx.companyId, name: { equals: name, mode: "insensitive" } }, select: { id: true, name: true, siret: true, defaultExpenseAccountId: true } })
  if (byName) {
    if (input.siret && !byName.siret) await tx.supplier.updateMany({ where: { id: byName.id, companyId: ctx.companyId, siret: null }, data: { siret: input.siret } })
    return { id: byName.id, name: byName.name, defaultExpenseAccountId: byName.defaultExpenseAccountId }
  }
  return tx.supplier.create({ data: { companyId: ctx.companyId, name, siret: input.siret }, select: { id: true, name: true, defaultExpenseAccountId: true } })
}

/** `status` absent : factures actives (rejetées masquées, retour 18/11/2026) ; "ALL" : toutes, rejetées comprises. */
/** `sort` absent : par date de facture ; "DEPOSIT" : derniers dépôts en premier (retrouver un lot scanné, quelles que soient les dates des pièces). */
export interface SupplierInvoiceFilters { search?: string; status?: "PENDING" | "VALIDATED" | "REJECTED" | "ALL"; page?: number; sort?: "DEPOSIT" }
export const SUPPLIER_PAGE_SIZE = 50

/** Filtre commun à la liste et à l'export comptable : mêmes critères, donc l'export contient exactement ce que la liste affiche. */
function supplierInvoiceWhere(companyId: string, f: Pick<SupplierInvoiceFilters, "search" | "status">): Prisma.SupplierInvoiceWhereInput {
  const where: Prisma.SupplierInvoiceWhereInput = { companyId }
  if (f.status === "ALL") { /* toutes */ } else if (f.status) where.status = f.status
  else where.status = { not: "REJECTED" }
  const q = f.search?.trim().slice(0, 100)
  if (q) {
    const digits = q.replace(/\s/g, "")
    where.OR = [{ supplierName: { contains: q, mode: "insensitive" } }, { number: { contains: q, mode: "insensitive" } }, ...(/^\d{9,14}$/.test(digits) ? [{ siret: { startsWith: digits } }] : []), { supplier: { name: { contains: q, mode: "insensitive" } } }]
  }
  return where
}

/** Plafond de l'export comptable (une ligne par facture). Au-delà, l'export est tronqué et le signale. */
export const SUPPLIER_EXPORT_MAX_ROWS = 50_000

/** Export comptable : toutes les factures correspondant aux filtres de la liste (sans pagination), en ordre chronologique. */
export async function listSupplierInvoicesForExport(db: Db, ctx: { companyId: string }, f: Pick<SupplierInvoiceFilters, "search" | "status">) {
  const rows = await db.supplierInvoice.findMany({
    where: supplierInvoiceWhere(ctx.companyId, f),
    orderBy: [{ date: "asc" }, { createdAt: "asc" }],
    take: SUPPLIER_EXPORT_MAX_ROWS + 1,
    select: { supplierName: true, siret: true, number: true, date: true, dueDate: true, totalHTCents: true, vatCents: true, totalTTCCents: true, vatRateBp: true, status: true, category: true, validatedAt: true, paidAt: true, expenseAccount: { select: { number: true, label: true } }, supplier: { select: { name: true } } },
  })
  return { rows: rows.slice(0, SUPPLIER_EXPORT_MAX_ROWS), truncated: rows.length > SUPPLIER_EXPORT_MAX_ROWS }
}

export async function listSupplierInvoices(db: Db, ctx: { companyId: string }, f: SupplierInvoiceFilters) {
  const where = supplierInvoiceWhere(ctx.companyId, f)
  const page = Math.max(1, Math.min(10_000, Math.trunc(f.page ?? 1)))
  const [total, rows] = await Promise.all([
    db.supplierInvoice.count({ where }),
    db.supplierInvoice.findMany({ where, orderBy: f.sort === "DEPOSIT" ? [{ createdAt: "desc" }, { id: "desc" }] : [{ date: "desc" }, { createdAt: "desc" }], skip: (page - 1) * SUPPLIER_PAGE_SIZE, take: SUPPLIER_PAGE_SIZE, select: { id: true, createdAt: true, supplierName: true, siret: true, number: true, date: true, dueDate: true, totalHTCents: true, vatCents: true, totalTTCCents: true, status: true, validatedAt: true, category: true, paidAt: true, fileId: true, expenseAccountId: true, expenseAccount: { select: { number: true, label: true } }, supplier: { select: { id: true, name: true } } } }),
  ])
  return { total, page, pageSize: SUPPLIER_PAGE_SIZE, rows }
}

export async function getSupplierInvoice(db: Db, ctx: { companyId: string }, id: string) {
  return db.supplierInvoice.findFirst({ where: { id, companyId: ctx.companyId }, include: { expenseAccount: { select: { id: true, number: true, label: true } }, supplier: { select: { id: true, name: true, siret: true } }, file: { select: { id: true, mime: true, size: true, originalName: true } } } })
}

/** Pièce jointe d'une facture fournisseur (société du contexte). */
export async function getSupplierInvoiceFile(db: Db, ctx: { companyId: string }, id: string) {
  const s = await db.supplierInvoice.findFirst({ where: { id, companyId: ctx.companyId }, select: { file: { select: { data: true, mime: true, originalName: true } } } })
  return s?.file ?? null
}

/**
 * Correctif P1-04 — règlement INTÉGRAL d'une facture fournisseur par rapprochement bancaire (appelé sous verrou FOR UPDATE de
 * la facture, dans la transaction du rapprochement, après contrôle du montant exact par l'appelant). Un échec (facture non
 * validée, déjà réglée, modifiée entre-temps) LÈVE : la transaction appelante est annulée — jamais un booléen ignoré.
 */
export async function settleSupplierInvoiceExact(tx: Tx, companyId: string, id: string, paidAt: Date): Promise<void> {
  const u = await tx.supplierInvoice.updateMany({ where: { id, companyId, status: "VALIDATED", paidAt: null }, data: { paidAt } })
  if (u.count !== 1) throw new LifecycleAbort("Facture fournisseur modifiée entre-temps : règlement annulé.")
}

// Doublons de factures fournisseurs (retour 18/11/2026, CALI GAME n° 36077 importée deux fois ; retour 04/12/2026, péage
// 5,20 € validé deux fois sous « VINCI Autoroutes » et « VINCI Autoroutes (Réseau Escota) »). Deux règles, la même à la saisie
// (alerte), dans la liste (signalement) et à la validation (refus) :
// 1) même fournisseur (SIRET, sinon nom exact) et même numéro ;
// 2) même numéro et même montant TTC, quel que soit le libellé du fournisseur — sauf si deux SIRET connus diffèrent.

/** Ce qu'on compare : le numéro, l'identité du fournisseur et, s'il est connu, le montant TTC. */
export interface DuplicateProbe { number: string; supplierName: string; siret: string | null; totalTTCCents?: bigint | null }
export interface ValidatedCandidate { id: string; number: string; supplierName: string; siret: string | null; totalTTCCents?: bigint | null; supplier: { name: string; siret: string | null } | null }

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** Montant saisi (« 5,20 ») en centimes pour la sonde de doublon ; saisie vide ou invalide ⇒ null (la règle 2 ne s'applique pas). */
export function euroInputToCentsOrNull(input: string | null | undefined): bigint | null {
  if (!input?.trim()) return null
  try { return parseEuroInputToCents(input) } catch { return null }
}

/** Numéro comparé sans espaces ni casse : « 12342687312 - 274 » et « 12342687312-274 » désignent la même pièce. */
export function normalizeInvoiceNumber(number: string): string { return number.replace(/\s+/g, "").toUpperCase() }

/**
 * Même pièce. Règle 1 — même fournisseur selon le rattachement de la validation (findOrCreateSupplier : même SIRET s'il est
 * connu des deux côtés, sinon même nom, casse ignorée) et même numéro (égalité stricte, comme l'index unique). Règle 2 — même
 * numéro normalisé et même montant TTC : le libellé du fournisseur lu par l'OCR varie d'un scan à l'autre et ne départage rien ;
 * seuls deux SIRET connus et différents prouvent deux émetteurs distincts.
 */
export function isSameInvoice(probe: DuplicateProbe, c: ValidatedCandidate): boolean {
  const siret = probe.siret?.trim() || null
  const candidateSirets = [c.siret, c.supplier?.siret].filter((v): v is string => !!v)
  const siretsKnown = !!siret && candidateSirets.length > 0
  if (probe.number.trim() === c.number.trim()) {
    if (siretsKnown ? candidateSirets.includes(siret) : [c.supplierName, c.supplier?.name].some(n => !!n && sameName(n, probe.supplierName))) return true
  }
  if (probe.totalTTCCents == null || c.totalTTCCents == null || probe.totalTTCCents !== c.totalTTCCents) return false
  if (normalizeInvoiceNumber(probe.number) !== normalizeInvoiceNumber(c.number)) return false
  return !(siretsKnown && !candidateSirets.includes(siret))
}

type DuplicateDb = { supplierInvoice: { findMany(args: Prisma.SupplierInvoiceFindManyArgs): Promise<unknown[]> } }

/**
 * Pour chaque sonde, l'identifiant d'une facture VALIDÉE qui la double (ou null). `exclude` : factures à ignorer (la sonde
 * elle-même). Une seule requête bornée par numéros et montants, filtrée par société.
 */
export async function findValidatedDuplicates(db: DuplicateDb, ctx: { companyId: string }, probes: readonly DuplicateProbe[], exclude: readonly string[] = []): Promise<(string | null)[]> {
  const numbers = [...new Set(probes.map(p => p.number.trim()).filter(Boolean))].slice(0, 200)
  if (!numbers.length) return probes.map(() => null)
  // Candidats : même numéro exact, ou même montant TTC (le numéro normalisé est alors comparé en mémoire).
  const amounts = [...new Set(probes.flatMap(p => p.totalTTCCents == null ? [] : [p.totalTTCCents]))].slice(0, 200)
  const candidates = await db.supplierInvoice.findMany({
    where: { companyId: ctx.companyId, status: "VALIDATED", OR: [{ number: { in: numbers } }, ...(amounts.length ? [{ totalTTCCents: { in: amounts } }] : [])], ...(exclude.length ? { id: { notIn: [...exclude] } } : {}) },
    select: { id: true, number: true, supplierName: true, siret: true, totalTTCCents: true, supplier: { select: { name: true, siret: true } } },
    orderBy: { validatedAt: "desc" }, take: 1000,
  }) as ValidatedCandidate[]
  return probes.map(p => candidates.find(c => isSameInvoice(p, c))?.id ?? null)
}
