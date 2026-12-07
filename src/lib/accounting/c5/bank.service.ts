// ═══════════════════════════════════════════════════════════════════════════
// Banque et rapprochement (SPEC-BILLING-C5 §3.5) : import CSV (relevé unique par sha256, opérations identifiées — P2-01),
// rapprochement automatique et manuel. Société de session.
//
// Correctifs P1-03 / P1-04 (revue Codex du 26/10/2026) : un rapprochement est UNE SEULE transaction (runAccountingTransaction)
// qui 1) verrouille l'opération bancaire (FOR UPDATE), 2) verrouille la pièce cible (facture client via recordPaymentCore —
// verrou + plafond C2 ; facture fournisseur via FOR UPDATE), 3) vérifie état, société, sens et montant, 4) crée le paiement
// lié par `bankTransactionId` (UNIQUE en base) ou règle la facture fournisseur (montant exactement égal au TTC), 5) passe
// l'opération à MATCHED avec ses liens dans la même écriture. Tout refus après la première écriture lève LifecycleAbort ⇒
// ROLLBACK complet ; un refus avant toute écriture est un simple résultat. Plus aucune réservation à expiration.
// Ordre des verrous (documenté, identique partout) : opération bancaire → pièce cible (facture client ou facture fournisseur).
// L'écriture comptable (A1) reste HORS transaction métier : idempotente par source, rattrapable par « Générer les écritures manquantes ».
//
// Correctif R4 (revue Codex R2 du 26/10/2026) — collisions d'identité ENTRE fichiers : sans identifiant bancaire, une ligne dont le
// tuple est déjà connu d'un relevé antérieur n'est PLUS éliminée comme doublon certain. Elle est conservée (PENDING, identité
// ambiguë, occurrence suivante, provenance `collisionOfId`) jusqu'à une résolution explicite et tracée (`resolveBankCollision` :
// DUPLICATE ⇒ IGNORED ; DISTINCT ⇒ rapprochable), par ligne ou pour tout un relevé. Ni rapprochement automatique, ni rapprochement
// manuel, ni « ignorer » avant résolution : aucun paiement incertain, aucune opération perdue sans décision humaine.
// ═══════════════════════════════════════════════════════════════════════════
import { createHash } from "node:crypto"
import type { Prisma, PrismaClient } from "@prisma/client"
import type { AccountingContext } from "@/lib/accounting/engine/posting"
import { runAccountingTransaction } from "@/lib/accounting/engine/transaction"
import { flushDeferredConstraints } from "@/lib/deferred-constraints"
import { recordPaymentTx } from "@/lib/billing/invoices/invoice.service"
import { centsToDecimalString, decimalToCents } from "@/lib/billing/money"
import { isBillingCompleteEnabled } from "@/lib/billing/billing-feature-flag"
import { LifecycleAbort, withLifecycleAbort } from "@/lib/billing/lifecycle-abort"
import { autoPostIfEnabled } from "./auto-post"
import type { LifecycleResult } from "@/lib/billing/quotes/quote-lifecycle.core"
import { MAX_BANK_BYTES, bankFingerprint, parseBankCsv, type BankColumnMapping } from "./bank-import"
import { settleSupplierInvoiceExact } from "./supplier-invoice.service"

type Db = PrismaClient
type Tx = Prisma.TransactionClient
export const MATCH_TOLERANCE_DAYS = 10

export const BANK_ERRORS = {
  notFound: "Opération bancaire introuvable.",
  notPending: "Cette opération est déjà rapprochée ou ignorée.",
  flagOff: "Le rapprochement avec une facture client nécessite la facturation complète (BILLING_COMPLETE_ENABLED).",
  debitOnInvoice: "Une opération débitrice ne règle pas une facture client.",
  creditOnSupplier: "Une opération créditrice ne règle pas une facture fournisseur.",
  supplierNotFound: "Facture fournisseur introuvable.",
  supplierNotValidated: "Seule une facture fournisseur validée peut être réglée.",
  supplierPaid: "Facture fournisseur déjà réglée.",
  supplierAmount: "Le montant de l'opération doit être exactement égal au TTC de la facture fournisseur (règlement intégral uniquement).",
  supplierConflict: "Facture fournisseur modifiée entre-temps : règlement annulé.",
  noTarget: "Cible de rapprochement manquante.",
  collisionUnresolved: "Cette opération est en collision avec une opération déjà importée d'un relevé antérieur : indiquez d'abord s'il s'agit d'un doublon ou d'une opération distincte.",
  notCollision: "Cette opération n'est pas une collision à résoudre (ou est déjà résolue).",
} as const

/** R4 : `collisions` = lignes conservées en attente de résolution (tuple déjà connu d'un relevé antérieur) ; `duplicates` = identité CERTAINE (identifiant bancaire déjà importé). */
export interface BankImportReport { importId: string; imported: number; duplicates: number; ambiguous: number; collisions: number; invalid: { row: number; error: string }[] }

/** `sourceSha256` : empreinte du fichier d'origine pour un relevé converti (PDF, Excel, OFX…) ; à défaut, empreinte du texte CSV. */
export async function importBankStatement(db: Db, ctx: AccountingContext, text: string, fileName: string, mapping: BankColumnMapping, sourceSha256?: string): Promise<LifecycleResult<BankImportReport>> {
  if (Buffer.byteLength(text, "utf8") > MAX_BANK_BYTES) return { ok: false, error: "Fichier trop volumineux (2 Mo maximum)." }
  const sha256 = sourceSha256 ?? createHash("sha256").update(text, "utf8").digest("hex")
  const ALREADY = "Ce relevé a déjà été importé."
  const parsed = parseBankCsv(ctx.companyId, text, mapping)
  if (parsed.lines.length === 0) return { ok: false, error: parsed.invalid[0]?.error ? `Aucune ligne valide (${parsed.invalid[0].error}).` : "Aucune ligne valide." }
  // Deux imports concurrents de relevés qui se chevauchent peuvent insérer la même empreinte au même instant : la contrainte
  // unique (companyId, fingerprint) refuse le second, qui est REJOUÉ (l'empreinte est alors connue ⇒ doublon) : jamais deux opérations.
  const report = await retryOnUniqueViolation(() => db.$transaction(async (tx): Promise<BankImportReport | "ALREADY"> => {
    // Contrôle du relevé DANS la fermeture rejouée : deux imports simultanés du même fichier ⇒ le second voit le premier committé.
    if (await tx.bankStatementImport.findFirst({ where: { companyId: ctx.companyId, sha256 }, select: { id: true } })) return "ALREADY"
    const imp = await tx.bankStatementImport.create({ data: { companyId: ctx.companyId, fileName: fileName.slice(0, 200), sha256, rowCount: parsed.lines.length, mapping: mapping as unknown as Prisma.InputJsonValue, importedById: ctx.userId }, select: { id: true } })
    // Identité CERTAINE : identifiant bancaire déjà importé pour la société ⇒ même opération, ignorée (doublon).
    const withId = parsed.lines.filter((l) => l.externalId)
    const knownIds = new Set((withId.length ? await tx.bankTransaction.findMany({ where: { companyId: ctx.companyId, fingerprint: { in: withId.map((l) => l.fingerprint) } }, select: { fingerprint: true } }) : []).map((k) => k.fingerprint))
    const freshWithId = withId.filter((l) => !knownIds.has(l.fingerprint))
    // R4 — Identité INCERTAINE : tuple (sans identifiant) déjà connu d'un relevé antérieur ⇒ COLLISION conservée (occurrence suivante,
    // ambiguë, provenance), à résoudre explicitement ; jamais éliminée comme doublon. Provenance : la n-ième occurrence du fichier
    // pointe vers la n-ième opération d'ORIGINE du même tuple (ni collision en attente, ni doublon confirmé), pour que des paiements
    // répétés (même jour, même montant, même libellé) aient chacun leur jumelle distincte ; à défaut, la plus ancienne connue.
    const tupleLines = parsed.lines.filter((l) => !l.externalId && l.tupleKey)
    const keys = [...new Set(tupleLines.map((l) => l.tupleKey as string))]
    const knownTuples = keys.length ? await tx.bankTransaction.findMany({ where: { companyId: ctx.companyId, tupleKey: { in: keys } }, select: { id: true, tupleKey: true, occurrence: true, collisionOfId: true, collisionResolution: true }, orderBy: { occurrence: "asc" } }) : []
    const knownByKey = new Map<string, { firstId: string; max: number; origins: string[] }>()
    for (const k of knownTuples) {
      const cur = knownByKey.get(k.tupleKey as string) ?? { firstId: k.id, max: 0, origins: [] }
      if (!k.collisionOfId || k.collisionResolution === "DISTINCT") cur.origins.push(k.id)
      cur.max = Math.max(cur.max, k.occurrence); knownByKey.set(k.tupleKey as string, cur)
    }
    type Row = { date: Date; label: string; amountCents: bigint; reference: string | null; fingerprint: string; externalId: string | null; occurrence: number; identityAmbiguous: boolean; tupleKey: string | null; collisionOfId: string | null }
    const rows: Row[] = freshWithId.map((l) => ({ date: l.date, label: l.label, amountCents: l.amountCents, reference: l.reference, fingerprint: l.fingerprint, externalId: l.externalId, occurrence: 1, identityAmbiguous: false, tupleKey: null, collisionOfId: null }))
    let collisions = 0
    for (const l of tupleLines) {
      const known = knownByKey.get(l.tupleKey as string)
      if (!known) { rows.push({ date: l.date, label: l.label, amountCents: l.amountCents, reference: l.reference, fingerprint: l.fingerprint, externalId: null, occurrence: l.occurrence, identityAmbiguous: l.identityAmbiguous, tupleKey: l.tupleKey, collisionOfId: null }); continue }
      const occurrence = known.max + l.occurrence
      rows.push({ date: l.date, label: l.label, amountCents: l.amountCents, reference: l.reference, fingerprint: bankFingerprint(ctx.companyId, l.date, l.amountCents, l.label, l.reference, occurrence), externalId: null, occurrence, identityAmbiguous: true, tupleKey: l.tupleKey, collisionOfId: known.origins[l.occurrence - 1] ?? known.origins[0] ?? known.firstId })
      collisions++
    }
    if (rows.length) await tx.bankTransaction.createMany({ data: rows.map((r) => ({ companyId: ctx.companyId, importId: imp.id, status: "PENDING" as const, ...r })) })
    // Un tuple désormais connu comme répété dans CE fichier rend AMBIGUËS ses occurrences inférieures déjà importées (encore PENDING).
    const repeated = tupleLines.filter((l) => l.identityAmbiguous)
    if (repeated.length) await tx.bankTransaction.updateMany({ where: { companyId: ctx.companyId, tupleKey: { in: [...new Set(repeated.map((l) => l.tupleKey as string))] }, status: "PENDING", identityAmbiguous: false }, data: { identityAmbiguous: true } })
    const ambiguous = rows.filter((r) => r.identityAmbiguous && !r.collisionOfId).length
    const duplicates = withId.length - freshWithId.length
    await tx.historyLog.create({ data: { companyId: ctx.companyId, actorId: ctx.userId, action: "CREATED", entityType: "BankStatementImport", entityId: imp.id, detail: `Relevé ${fileName} importé : ${rows.length} opération(s) dont ${collisions} collision(s) à résoudre (tuple déjà connu d'un relevé antérieur), ${duplicates} doublon(s) certain(s) (identifiant bancaire)${ambiguous ? `, ${ambiguous} à identité ambiguë (rapprochement manuel)` : ""}` } })
    await flushDeferredConstraints(tx)
    return { importId: imp.id, imported: rows.length - collisions, duplicates, ambiguous, collisions, invalid: parsed.invalid }
  }))
  if (report === "ALREADY") return { ok: false, error: ALREADY }
  return { ok: true, value: report }
}

async function retryOnUniqueViolation<T>(fn: () => Promise<T>, attempts = 3): Promise<T> {
  for (let i = 1; ; i++) {
    try { return await fn() } catch (e) {
      const code = (e as { code?: string }).code
      if (code !== "P2002" || i >= attempts) throw e
    }
  }
}

const dayDiff = (a: Date, b: Date) => Math.abs(a.getTime() - b.getTime()) / 86_400_000

type OpenInvoice = { id: string; number: string; clientName: string; issueDate: Date; dueDate: Date | null; remainingCents: bigint }
type OpenSupplier = { id: string; number: string; supplierName: string; date: Date; totalTTCCents: bigint }

/** Factures émises non soldées (reste = TTC − paiements − avoirs partiels) et factures fournisseurs validées impayées. */
export async function loadOpenItems(db: Db, ctx: { companyId: string }): Promise<{ invoices: OpenInvoice[]; suppliers: OpenSupplier[] }> {
  const open = await db.invoice.findMany({ where: { companyId: ctx.companyId, status: { in: ["SENT", "PARTIAL"] }, kind: { not: "CREDIT_NOTE" } }, select: { id: true, number: true, issueDate: true, dueDate: true, totalTTC: true, client: { select: { name: true } }, payments: { select: { amountCents: true } }, creditNotes: { where: { creditScope: "PARTIAL", status: { not: "CANCELLED" } }, select: { totalTTC: true } } } })
  const invoices = open.map((i) => ({ id: i.id, number: i.number, clientName: i.client.name, issueDate: i.issueDate, dueDate: i.dueDate, remainingCents: decimalToCents(i.totalTTC) - i.payments.reduce((s, p) => s + p.amountCents, BigInt(0)) - i.creditNotes.reduce((s, c) => s + decimalToCents(c.totalTTC), BigInt(0)) })).filter((i) => i.remainingCents > BigInt(0))
  const suppliers = await db.supplierInvoice.findMany({ where: { companyId: ctx.companyId, status: "VALIDATED", paidAt: null }, select: { id: true, number: true, supplierName: true, date: true, totalTTCCents: true } })
  return { invoices, suppliers }
}

/** Candidats pour une opération (chargement des pièces ouvertes injectable pour éviter N+1 en rapprochement automatique). */
export async function matchCandidates(db: Db, ctx: { companyId: string }, txId: string, items?: { invoices: OpenInvoice[]; suppliers: OpenSupplier[] }) {
  const companyId = ctx.companyId
  const t = await db.bankTransaction.findFirst({ where: { id: txId, companyId }, select: { id: true, date: true, amountCents: true, reference: true, label: true, status: true, identityAmbiguous: true } })
  if (!t) return null
  const open = items ?? await loadOpenItems(db, ctx)
  if (t.amountCents > BigInt(0)) {
    const invoices = open.invoices
      .map((i) => ({ ...i, exact: i.remainingCents === t.amountCents, refMatch: !!(t.reference ?? "").toUpperCase().includes(i.number.toUpperCase()) || t.label.toUpperCase().includes(i.number.toUpperCase()), dateMatch: dayDiff(t.date, i.dueDate ?? i.issueDate) <= MATCH_TOLERANCE_DAYS }))
      .sort((a, b) => Number(b.exact) - Number(a.exact) || Number(b.refMatch) - Number(a.refMatch) || Number(b.dateMatch) - Number(a.dateMatch))
    return { transaction: t, invoices, supplierInvoices: [] as (OpenSupplier & { exact: boolean; refMatch: boolean; dateMatch: boolean })[] }
  }
  const abs = -t.amountCents
  // Même famille (audit R4, T2 #1) : comme pour les factures client, l'automate exige référence/libellé OU date à ± tolérance, pas le seul montant.
  return { transaction: t, invoices: [] as (OpenInvoice & { exact: boolean; refMatch: boolean; dateMatch: boolean })[], supplierInvoices: open.suppliers.map((s) => ({ ...s, exact: s.totalTTCCents === abs, refMatch: !!(t.reference ?? "").toUpperCase().includes(s.number.toUpperCase()) || t.label.toUpperCase().includes(s.number.toUpperCase()), dateMatch: dayDiff(t.date, s.date) <= MATCH_TOLERANCE_DAYS })).sort((a, b) => Number(b.exact) - Number(a.exact) || Number(b.refMatch) - Number(a.refMatch)) }
}

export interface ReconcileReport { matched: number; unmatched: number; ambiguous: number; errors: { transactionId: string; error: string }[] }

/**
 * Rapprochement automatique : montant exact ET (référence/libellé contient le n° OU date à ± tolérance) ; une seule candidate.
 * P2-01 : une opération à identité ambiguë n'est JAMAIS rapprochée automatiquement (aucun paiement incertain) : rapprochement manuel.
 */
export async function autoReconcile(db: Db, ctx: AccountingContext, limit = 500): Promise<ReconcileReport> {
  const pending = await db.bankTransaction.findMany({ where: { companyId: ctx.companyId, status: "PENDING" }, orderBy: { date: "asc" }, take: limit, select: { id: true, identityAmbiguous: true, collisionOfId: true, collisionResolution: true } })
  const report: ReconcileReport = { matched: 0, unmatched: 0, ambiguous: 0, errors: [] }
  let items = await loadOpenItems(db, ctx)
  // Même famille (audit R4, T2 #2) : une pièce convoitée par PLUSIEURS opérations en attente (même montant exact, référence ou date) n'est
  // rapprochée par aucune — le résultat ne dépend plus de l'ordre de traitement ; résolution manuelle.
  const eligible = pending.filter((p) => !(p.identityAmbiguous || (p.collisionOfId && !p.collisionResolution)))
  const contested = new Map<string, number>()
  const prepass = new Map<string, Awaited<ReturnType<typeof matchCandidates>>>()
  for (const p of eligible) {
    const c = await matchCandidates(db, ctx, p.id, items)
    prepass.set(p.id, c)
    if (!c) continue
    for (const i of c.invoices.filter((i) => i.exact && (i.refMatch || i.dateMatch))) contested.set(`inv:${i.id}`, (contested.get(`inv:${i.id}`) ?? 0) + 1)
    for (const s0 of c.supplierInvoices.filter((s0) => s0.exact && (s0.refMatch || s0.dateMatch))) contested.set(`sup:${s0.id}`, (contested.get(`sup:${s0.id}`) ?? 0) + 1)
  }
  for (const p of pending) {
    // P2-01 : identité ambiguë ⇒ jamais automatique ; R4 : collision non résolue ⇒ jamais automatique (ambiguë par construction).
    if (p.identityAmbiguous || (p.collisionOfId && !p.collisionResolution)) { report.ambiguous++; continue }
    // Candidats de la pré-passe réutilisés tant qu'aucun rapprochement n'a modifié les pièces ouvertes (sinon recalcul).
    const c = report.matched === 0 ? prepass.get(p.id) ?? null : await matchCandidates(db, ctx, p.id, items)
    if (!c) continue
    const exactInv = c.invoices.filter((i) => i.exact && (i.refMatch || i.dateMatch) && (contested.get(`inv:${i.id}`) ?? 0) <= 1)
    const exactSup = c.supplierInvoices.filter((s0) => s0.exact && (s0.refMatch || s0.dateMatch) && (contested.get(`sup:${s0.id}`) ?? 0) <= 1)
    try {
      const target = exactInv.length === 1 ? { invoiceId: exactInv[0].id } : exactSup.length === 1 && c.transaction.amountCents < BigInt(0) ? { supplierInvoiceId: exactSup[0].id } : null
      if (!target) { report.unmatched++; continue }
      const r = await matchTransaction(db, ctx, p.id, target)
      if (r.ok) { report.matched++; items = await loadOpenItems(db, ctx) } else report.errors.push({ transactionId: p.id, error: r.error })
    } catch (e) { report.errors.push({ transactionId: p.id, error: e instanceof Error ? e.message.slice(0, 120) : "erreur" }) }
  }
  return report
}

/** Points d'interruption réservés aux tests PostgreSQL (simulation d'une panne au milieu ou après la transaction). Jamais actifs en production. */
export interface BankReconcileTestHooks {
  afterPaymentCreated?: (tx: Tx, paymentId: string) => Promise<void>
  afterSupplierSettled?: (tx: Tx, supplierInvoiceId: string) => Promise<void>
  afterMatched?: (tx: Tx, transactionId: string) => Promise<void>
  afterCommit?: (transactionId: string) => Promise<void>
}
let testHooks: BankReconcileTestHooks | null = null
export function setBankReconcileHooksForTests(hooks: BankReconcileTestHooks | null): void { testHooks = hooks }

async function lockBankTransaction(tx: Tx, txId: string, companyId: string): Promise<void> {
  await tx.$queryRaw`SELECT 1 FROM "bank_transactions" WHERE "id" = ${txId} AND "companyId" = ${companyId} FOR UPDATE`
}
async function lockSupplierInvoice(tx: Tx, id: string, companyId: string): Promise<void> {
  await tx.$queryRaw`SELECT 1 FROM "supplier_invoices" WHERE "id" = ${id} AND "companyId" = ${companyId} FOR UPDATE`
}

export interface MatchTarget { invoiceId?: string; supplierInvoiceId?: string; ignore?: boolean; notes?: string | null }

/**
 * Rapprochement d'une opération, en UNE transaction :
 * - facture client (créditrice) ⇒ paiement C2 (verrou de la facture, montant = montant de l'opération, refus au-delà du reste
 *   à payer, PARTIAL/PAID recalculé) lié par `bankTransactionId` (unique) puis MATCHED avec paiement et facture dans la même écriture ;
 * - facture fournisseur (débitrice) ⇒ verrou de la facture, société, VALIDATED, impayée, montant absolu = TTC ; MATCHED et `paidAt`
 *   dans la même transaction (règlement intégral uniquement, pas de règlement partiel fournisseur) ;
 * - « ignorer » ⇒ IGNORED (instruction conditionnelle unique).
 * Un refus après la première écriture lève LifecycleAbort ⇒ ROLLBACK ; converti en { ok: false } hors transaction.
 * Rejeu d'une opération déjà rapprochée ⇒ { ok: false, notPending } sans effet.
 */
export async function matchTransaction(db: Db, ctx: AccountingContext, txId: string, target: MatchTarget): Promise<LifecycleResult<{ status: string }>> {
  if (target.ignore) {
    // R4 : une collision non résolue ne s'ignore pas « en passant » : la décision doublon/distinct est explicite et tracée.
    const u = await db.bankTransaction.updateMany({ where: { id: txId, companyId: ctx.companyId, status: "PENDING", OR: [{ collisionOfId: null }, { collisionResolution: { not: null } }] }, data: { status: "IGNORED", matchedAt: new Date(), notes: target.notes ?? null } })
    if (u.count === 1) return { ok: true, value: { status: "IGNORED" } }
    const exists = await db.bankTransaction.findFirst({ where: { id: txId, companyId: ctx.companyId }, select: { id: true, status: true, collisionOfId: true, collisionResolution: true } })
    if (exists?.status === "PENDING" && exists.collisionOfId && !exists.collisionResolution) return { ok: false, error: BANK_ERRORS.collisionUnresolved }
    return { ok: false, error: exists ? BANK_ERRORS.notPending : BANK_ERRORS.notFound }
  }
  if (!target.invoiceId && !target.supplierInvoiceId) return { ok: false, error: BANK_ERRORS.noTarget }
  // Les paiements de factures client relèvent de la facturation complète (C2) : jamais sans son drapeau.
  if (target.invoiceId && !isBillingCompleteEnabled()) return { ok: false, error: BANK_ERRORS.flagOff }
  const now = new Date()
  const r = await withLifecycleAbort(() => runAccountingTransaction(db, async (tx): Promise<LifecycleResult<{ status: string; paymentId: string | null }>> => {
    // Verrou 1 : l'opération bancaire (puis relecture sous verrou).
    await lockBankTransaction(tx, txId, ctx.companyId)
    const t = await tx.bankTransaction.findFirst({ where: { id: txId, companyId: ctx.companyId }, select: { id: true, status: true, date: true, amountCents: true, reference: true, label: true, collisionOfId: true, collisionResolution: true } })
    if (!t) return { ok: false, error: BANK_ERRORS.notFound }
    if (t.status !== "PENDING") return { ok: false, error: BANK_ERRORS.notPending }
    // R4 : aucun paiement (même manuel) sur une collision non résolue.
    if (t.collisionOfId && !t.collisionResolution) return { ok: false, error: BANK_ERRORS.collisionUnresolved }
    let paymentId: string | null = null
    let detail: string
    if (target.invoiceId) {
      if (t.amountCents <= BigInt(0)) return { ok: false, error: BANK_ERRORS.debitOnInvoice }
      // Verrou 2 : la facture (recordPaymentCore : FOR UPDATE, plafond du reste à payer, société). Un refus ici n'a rien écrit.
      const p = await recordPaymentTx(tx, { companyId: ctx.companyId, userId: ctx.userId }, target.invoiceId, { amountCents: t.amountCents, method: "TRANSFER", paidAt: t.date, reference: (t.reference ?? t.label).slice(0, 100), notes: `Rapprochement bancaire ${t.id}`, bankTransactionId: t.id }, now)
      if (!p.ok) return p
      paymentId = p.value.paymentId
      if (testHooks?.afterPaymentCreated) await testHooks.afterPaymentCreated(tx, paymentId)
      const claimed = await tx.bankTransaction.updateMany({ where: { id: t.id, companyId: ctx.companyId, status: "PENDING" }, data: { status: "MATCHED", matchedInvoiceId: target.invoiceId, matchedPaymentId: paymentId, matchedAt: now, notes: target.notes ?? null } })
      if (claimed.count !== 1) throw new LifecycleAbort(BANK_ERRORS.notPending)
      detail = `Opération bancaire ${t.id} (${centsToDecimalString(t.amountCents)} €) rapprochée avec la facture ${target.invoiceId} — paiement ${paymentId} (${p.value.status}, reste ${centsToDecimalString(p.value.remainingCents)} €)`
    } else {
      const supplierInvoiceId = target.supplierInvoiceId as string
      if (t.amountCents >= BigInt(0)) return { ok: false, error: BANK_ERRORS.creditOnSupplier }
      // Verrou 2 : la facture fournisseur, puis contrôles sous verrou (société via le filtre, statut, impayée, montant exact).
      await lockSupplierInvoice(tx, supplierInvoiceId, ctx.companyId)
      const s = await tx.supplierInvoice.findFirst({ where: { id: supplierInvoiceId, companyId: ctx.companyId }, select: { id: true, number: true, status: true, paidAt: true, totalTTCCents: true } })
      if (!s) return { ok: false, error: BANK_ERRORS.supplierNotFound }
      if (s.status !== "VALIDATED") return { ok: false, error: BANK_ERRORS.supplierNotValidated }
      if (s.paidAt) return { ok: false, error: BANK_ERRORS.supplierPaid }
      if (-t.amountCents !== s.totalTTCCents) return { ok: false, error: `${BANK_ERRORS.supplierAmount} (TTC : ${centsToDecimalString(s.totalTTCCents)} €, opération : ${centsToDecimalString(-t.amountCents)} €)` }
      const claimed = await tx.bankTransaction.updateMany({ where: { id: t.id, companyId: ctx.companyId, status: "PENDING" }, data: { status: "MATCHED", matchedSupplierInvoiceId: s.id, matchedAt: now, notes: target.notes ?? null } })
      if (claimed.count !== 1) throw new LifecycleAbort(BANK_ERRORS.notPending)
      // Un échec ici (facture modifiée entre-temps) LÈVE ⇒ ROLLBACK des deux objets.
      await settleSupplierInvoiceExact(tx, ctx.companyId, s.id, t.date)
      if (testHooks?.afterSupplierSettled) await testHooks.afterSupplierSettled(tx, s.id)
      detail = `Opération bancaire ${t.id} (${centsToDecimalString(t.amountCents)} €) rapprochée avec la facture fournisseur ${s.number} — réglée en totalité`
    }
    await tx.historyLog.create({ data: { companyId: ctx.companyId, actorId: ctx.userId, action: "UPDATED", entityType: "BankTransaction", entityId: t.id, detail } })
    if (testHooks?.afterMatched) await testHooks.afterMatched(tx, t.id)
    await flushDeferredConstraints(tx)
    return { ok: true, value: { status: "MATCHED", paymentId } }
  }))
  if (!r.ok) return r
  if (testHooks?.afterCommit) await testHooks.afterCommit(txId)
  // Écriture comptable du paiement : hors transaction, idempotente et non bloquante (rattrapable par « Générer les écritures manquantes »).
  if (r.value.paymentId) await autoPostIfEnabled(db, { companyId: ctx.companyId, userId: ctx.userId }, "PAYMENT", r.value.paymentId)
  return { ok: true, value: { status: r.value.status } }
}

export type BankCollisionResolutionValue = "DUPLICATE" | "DISTINCT"

/**
 * R4 — résolution explicite d'une collision inter-fichiers (sous verrou de l'opération, PENDING, non résolue) :
 * - DUPLICATE : même mouvement que l'opération de provenance ⇒ IGNORED (aucun paiement), note et journal ;
 * - DISTINCT : second mouvement réel ⇒ rapprochable (manuellement ; automatiquement si son tuple n'est pas aussi répété dans son propre relevé).
 * Rejeu ou opération non concernée ⇒ refus sans effet. La résolution est irréversible (nouvelle décision = nouvel import).
 */
export async function resolveBankCollision(db: Db, ctx: AccountingContext, txId: string, resolution: BankCollisionResolutionValue, notes: string | null = null): Promise<LifecycleResult<{ status: string }>> {
  const now = new Date()
  // Même enveloppe que matchTransaction (décision à effet financier : un doublon ne produira jamais de paiement) : rejeu 40P01/P2034, délais, LifecycleAbort ⇒ ROLLBACK.
  return withLifecycleAbort(() => runAccountingTransaction(db, async (tx): Promise<LifecycleResult<{ status: string }>> => {
    await lockBankTransaction(tx, txId, ctx.companyId)
    const t = await tx.bankTransaction.findFirst({ where: { id: txId, companyId: ctx.companyId }, select: { id: true, status: true, importId: true, tupleKey: true, collisionOfId: true, collisionResolution: true, collisionOf: { select: { id: true, occurrence: true, import: { select: { fileName: true } } } } } })
    if (!t) return { ok: false, error: BANK_ERRORS.notFound }
    if (t.status !== "PENDING" || !t.collisionOfId || t.collisionResolution) return { ok: false, error: BANK_ERRORS.notCollision }
    const origin = `opération ${t.collisionOfId}${t.collisionOf ? ` (relevé ${t.collisionOf.import.fileName}, occurrence ${t.collisionOf.occurrence})` : ""}`
    if (resolution === "DUPLICATE") {
      const u = await tx.bankTransaction.updateMany({ where: { id: t.id, companyId: ctx.companyId, status: "PENDING", collisionResolution: null }, data: { status: "IGNORED", matchedAt: now, collisionResolution: "DUPLICATE", collisionResolvedAt: now, notes: `Doublon de l'${origin}${notes ? ` — ${notes}` : ""}` } })
      if (u.count !== 1) throw new LifecycleAbort(BANK_ERRORS.notCollision)
    } else {
      // Distincte de la provenance ; reste ambiguë seulement si son tuple est répété dans SON relevé (règle P2-01).
      const sameFile = await tx.bankTransaction.count({ where: { companyId: ctx.companyId, importId: t.importId, tupleKey: t.tupleKey, id: { not: t.id } } })
      const u = await tx.bankTransaction.updateMany({ where: { id: t.id, companyId: ctx.companyId, status: "PENDING", collisionResolution: null }, data: { collisionResolution: "DISTINCT", collisionResolvedAt: now, identityAmbiguous: sameFile > 0, notes: `Opération distincte de l'${origin}${notes ? ` — ${notes}` : ""}` } })
      if (u.count !== 1) throw new LifecycleAbort(BANK_ERRORS.notCollision)
    }
    await tx.historyLog.create({ data: { companyId: ctx.companyId, actorId: ctx.userId, action: "UPDATED", entityType: "BankTransaction", entityId: t.id, detail: `Collision d'identité résolue : ${resolution === "DUPLICATE" ? "doublon (ignorée)" : "opération distincte (rapprochable)"} — ${origin}`, newValue: { collisionResolution: resolution, collisionOfId: t.collisionOfId } } })
    await flushDeferredConstraints(tx)
    return { ok: true, value: { status: resolution === "DUPLICATE" ? "IGNORED" : "PENDING" } }
  }))
}

/** R4 — résolution en bloc des collisions non résolues d'un relevé (cas courant : relevés qui se chevauchent ⇒ tout doublon). */
export async function resolveImportCollisions(db: Db, ctx: AccountingContext, importId: string, resolution: BankCollisionResolutionValue): Promise<LifecycleResult<{ resolved: number }>> {
  const imp = await db.bankStatementImport.findFirst({ where: { id: importId, companyId: ctx.companyId }, select: { id: true } })
  if (!imp) return { ok: false, error: "Relevé introuvable." }
  const pending = await db.bankTransaction.findMany({ where: { companyId: ctx.companyId, importId, status: "PENDING", collisionOfId: { not: null }, collisionResolution: null }, select: { id: true }, orderBy: { id: "asc" } })
  let resolved = 0
  for (const p of pending) { const r = await resolveBankCollision(db, ctx, p.id, resolution); if (r.ok) resolved++ }
  return { ok: true, value: { resolved } }
}

/** Libellés de paiement par carte : « Carte **1234 », « CB MAGASIN », « PAIEMENT CB 0412 », « ACHAT CB* »… (insensible à la casse). */
const CARD_LABEL: Prisma.BankTransactionWhereInput[] = [
  { label: { contains: "carte", mode: "insensitive" } },
  { label: { startsWith: "cb ", mode: "insensitive" } }, { label: { startsWith: "cb*", mode: "insensitive" } },
  { label: { contains: " cb ", mode: "insensitive" } }, { label: { contains: " cb*", mode: "insensitive" } },
  { label: { endsWith: " cb", mode: "insensitive" } },
]
/** Filtres d'affichage de la liste (lecture seule) : recherche dans le libellé, sens, nature (carte ou non), relevé d'origine. */
export interface BankListFilters { status?: "PENDING" | "MATCHED" | "IGNORED"; page?: number; q?: string; direction?: "in" | "out"; nature?: "card" | "other"; importId?: string }
export async function listBankTransactions(db: Db, ctx: { companyId: string }, f: BankListFilters) {
  const companyId = ctx.companyId
  const q = (f.q ?? "").trim().slice(0, 100)
  const filters: Prisma.BankTransactionWhereInput = {
    ...(q ? { OR: [{ label: { contains: q, mode: "insensitive" } }, { reference: { contains: q, mode: "insensitive" } }] } : {}),
    ...(f.direction === "in" ? { amountCents: { gt: BigInt(0) } } : f.direction === "out" ? { amountCents: { lt: BigInt(0) } } : {}),
    ...(f.nature === "card" ? { OR: CARD_LABEL } : f.nature === "other" ? { NOT: { OR: CARD_LABEL } } : {}),
    ...(f.importId ? { importId: f.importId } : {}),
  }
  const where: Prisma.BankTransactionWhereInput = { companyId, ...(f.status ? { status: f.status } : {}), ...filters }
  const page = Math.max(1, Math.min(10_000, Math.trunc(f.page ?? 1)))
  const [total, rows, summary] = await Promise.all([
    db.bankTransaction.count({ where }),
    db.bankTransaction.findMany({ where, orderBy: [{ date: "desc" }, { createdAt: "desc" }], skip: (page - 1) * 100, take: 100, select: { id: true, date: true, label: true, amountCents: true, reference: true, status: true, matchedAt: true, notes: true, externalId: true, occurrence: true, identityAmbiguous: true, importId: true, collisionOfId: true, collisionResolution: true, collisionOf: { select: { id: true, occurrence: true, status: true, import: { select: { fileName: true, createdAt: true } } } }, matchedInvoice: { select: { id: true, number: true } }, matchedSupplierInvoice: { select: { id: true, number: true, supplierName: true } } } }),
    db.bankTransaction.groupBy({ by: ["status"], where: { companyId, ...filters }, _count: { _all: true } }),
  ])
  return { total, page, pageSize: 100, rows, counts: Object.fromEntries(summary.map((s) => [s.status, s._count._all])) as Record<string, number> }
}

/** Relevés importés de la société, avec leur période, leurs totaux et les collisions restant à résoudre (lecture seule). */
export async function listBankImports(db: Db, ctx: { companyId: string }) {
  const companyId = ctx.companyId
  const [imports, all, credits, debits, collisions] = await Promise.all([
    db.bankStatementImport.findMany({ where: { companyId }, orderBy: { createdAt: "desc" }, take: 200, select: { id: true, fileName: true, createdAt: true } }),
    db.bankTransaction.groupBy({ by: ["importId"], where: { companyId }, _count: { _all: true }, _min: { date: true }, _max: { date: true } }),
    db.bankTransaction.groupBy({ by: ["importId"], where: { companyId, amountCents: { gt: BigInt(0) } }, _sum: { amountCents: true } }),
    db.bankTransaction.groupBy({ by: ["importId"], where: { companyId, amountCents: { lt: BigInt(0) } }, _sum: { amountCents: true } }),
    db.bankTransaction.groupBy({ by: ["importId"], where: { companyId, collisionOfId: { not: null }, collisionResolution: null }, _count: { _all: true } }),
  ])
  const byId = <T extends { importId: string }>(rows: T[]) => new Map(rows.map((r) => [r.importId, r]))
  const a = byId(all), c = byId(credits), d = byId(debits), k = byId(collisions)
  return imports.map((i) => ({
    id: i.id, fileName: i.fileName, importedAt: i.createdAt, count: a.get(i.id)?._count._all ?? 0, from: a.get(i.id)?._min.date ?? null, to: a.get(i.id)?._max.date ?? null,
    creditCents: c.get(i.id)?._sum.amountCents ?? BigInt(0), debitCents: -(d.get(i.id)?._sum.amountCents ?? BigInt(0)), collisions: k.get(i.id)?._count._all ?? 0,
  })).sort((x, y) => (y.to?.getTime() ?? 0) - (x.to?.getTime() ?? 0))
}
