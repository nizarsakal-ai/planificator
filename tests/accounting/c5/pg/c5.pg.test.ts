// Lot C5 — tests PostgreSQL : écritures sourcées idempotentes (facture multi-taux, avoir, acompte, paiement, contre-passation,
// facture fournisseur), tableau de bord isolé par société, TVA débits/encaissements, FEC, banque (import, doublons, rapprochement), OCR/validation.
import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import { PrismaClient } from "@prisma/client"
import { setBillingClockForTests } from "@/lib/billing/clock"
import { RecordingMailer, setBillingMailerForTests } from "@/lib/billing/mail/mailer"
import { ensureBaseReferential } from "@/lib/accounting/engine/setup"
import { openFiscalYear } from "@/lib/accounting/engine/fiscal-years"
import { verifyChain } from "@/lib/accounting/engine/posting"
import { trialBalance } from "@/lib/accounting/engine/reads"
import { parseInvoiceForm } from "@/lib/billing/invoices/invoice-schemas"
import { createDraftInvoice, issueInvoice, recordPayment, reversePayment } from "@/lib/billing/invoices/invoice.service"
import { createPartialCreditNote } from "@/lib/billing/invoices/credit-note.service"
import { postInvoiceEntry, postMissingDocuments, postPaymentEntry } from "@/lib/accounting/c5/postings"
import { runAccountingTransaction } from "@/lib/accounting/engine/transaction"
import { accountingDashboard } from "@/lib/accounting/c5/dashboard"
import { computeVat } from "@/lib/accounting/c5/vat"
import { declareVat } from "@/lib/accounting/c5/vat-declaration"
import { buildFec } from "@/lib/accounting/c5/fec"
import { autoReconcile, importBankStatement, matchTransaction } from "@/lib/accounting/c5/bank.service"
import { cancelSupplierInvoice, createSupplierInvoice, storeSupplierFile, validateSupplierInvoice, extractSupplierInvoice } from "@/lib/accounting/c5/supplier-invoice.service"
import { setOcrProviderForTests, type OcrExtraction } from "@/lib/accounting/c5/ocr-provider"

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL requis (base PostgreSQL jetable migrée)")
const db = new PrismaClient()
const A = { companyId: "coA", userId: "admA" }
const B = { companyId: "coB", userId: "admB" }
const now = new Date("2026-03-10T10:00:00Z")
const ids: Record<string, string> = {}
const D = (s: string) => new Date(`${s}T00:00:00Z`)
async function issued(ctx: typeof A, worksiteId: string, lines: { designation: string; quantity: string; unitPrice: string; vatRate: string }[]) {
  const p = parseInvoiceForm({ worksiteId, lines }); if (!p.ok) throw new Error(p.error)
  const d = await createDraftInvoice(db, ctx, p.value, now); if (!d.ok) throw new Error(d.error)
  const r = await issueInvoice(db, ctx, d.value.id, now); if (!r.ok) throw new Error(r.error)
  return d.value.id
}
async function balance(ctx: typeof A, number: string) {
  const fy = await db.fiscalYear.findFirstOrThrow({ where: { companyId: ctx.companyId } })
  const rows = await trialBalance(db, ctx, fy.id)
  const r = rows.find((x) => x.number === number)
  return r ? r.balanceCents : BigInt(0)
}

before(async () => {
  setBillingClockForTests(() => now) // R3/S3 : horloge de décision déterministe (= now) ; les déclarations fixent une horloge postérieure à la période
  // Le rapprochement avec une facture client enregistre un paiement C2 : il exige la facturation complète (drapeau).
  process.env.BILLING_COMPLETE_ENABLED = "true"
  setBillingMailerForTests(new RecordingMailer())
  await db.$executeRawUnsafe(`INSERT INTO companies(id,name,slug,siret,address,"updatedAt") VALUES ('coA','Société A','a','12345678900012','1 rue A',now()),('coB','Société B','b','98765432100011','2 rue B',now())`)
  await db.$executeRawUnsafe(`INSERT INTO users(id,email,password,role,"companyId","updatedAt","aiConsentAt") VALUES ('admA','a@x','x','ADMIN','coA',now(),now()),('admB','b@x','x','ADMIN','coB',now(),now())`)
  await db.$executeRawUnsafe(`INSERT INTO clients(id,"companyId",name,email,address,"updatedAt") VALUES ('clA','coA','Client A','client-a@example.test','10 rue',now()),('clB','coB','Client B','client-b@example.test','11 rue',now())`)
  await db.$executeRawUnsafe(`INSERT INTO worksites(id,"companyId","clientId","createdById",name,"updatedAt") VALUES ('wA','coA','clA','admA','Maison A',now()),('wB','coB','clB','admB','Maison B',now())`)
  for (const ctx of [A, B]) {
    await db.$transaction((tx) => ensureBaseReferential(tx, ctx))
    await db.$transaction((tx) => openFiscalYear(tx, ctx, { startDate: D("2026-01-01"), endDate: D("2026-12-31") }))
  }
})
after(async () => { setBillingMailerForTests(null); setOcrProviderForTests(null); await db.$disconnect() })

describe("Écritures depuis les pièces", () => {
  it("facture multi-taux ⇒ écriture VT équilibrée validée (411 = 706 + 44571 par taux) ; régénération idempotente ; société B refusée", async () => {
    ids.inv = await issued(A, "wA", [{ designation: "Pose", quantity: "1", unitPrice: "1000", vatRate: "20" }, { designation: "Finitions", quantity: "1", unitPrice: "100", vatRate: "10" }])
    const r1 = await runAccountingTransaction(db, (tx) => postInvoiceEntry(tx, A, ids.inv))
    assert.equal(r1.existing, false)
    const r2 = await runAccountingTransaction(db, (tx) => postInvoiceEntry(tx, A, ids.inv))
    assert.deepEqual(r2, { entryId: r1.entryId, existing: true })
    const e = await db.journalEntry.findUniqueOrThrow({ where: { id: r1.entryId }, include: { lines: { include: { account: true } } } })
    assert.equal(e.status, "VALIDATED"); assert.equal(e.sourceType, "INVOICE"); assert.equal(e.documentRef, "FAC-2026-0001")
    const by = (n: string) => e.lines.filter((l) => l.account.number === n)
    assert.equal(by("411000")[0].debitCents, BigInt(131000)); assert.equal(by("706000").reduce((s, l) => s + l.creditCents, BigInt(0)), BigInt(110000)); assert.equal(by("445710").reduce((s, l) => s + l.creditCents, BigInt(0)), BigInt(21000))
    assert.deepEqual(by("445710").map((l) => l.vatRateBp).sort(), [1000, 2000])
    await assert.rejects(runAccountingTransaction(db, (tx) => postInvoiceEntry(tx, B, ids.inv)), /DOCUMENT_NOT_FOUND/)
    assert.equal(await db.journalEntry.count({ where: { companyId: "coA" } }), 1)
  })
  it("paiement ⇒ BQ (512/411) ; contre-passation ⇒ écriture inverse ; avoir partiel ⇒ VT inverse ; génération en lot sans doublon", async () => {
    const p = await recordPayment(db, A, ids.inv, { amountCents: BigInt(31000), method: "TRANSFER", paidAt: now, reference: null, notes: null }, now)
    assert.ok(p.ok); if (!p.ok) return
    const pe = await runAccountingTransaction(db, (tx) => postPaymentEntry(tx, A, p.value.paymentId))
    const e = await db.journalEntry.findUniqueOrThrow({ where: { id: pe.entryId }, include: { lines: { include: { account: true } }, journal: true } })
    assert.equal(e.journal.code, "BQ"); assert.equal(e.lines.find((l) => l.account.number === "512000")?.debitCents, BigInt(31000)); assert.equal(e.lines.find((l) => l.account.number === "411000")?.creditCents, BigInt(31000))
    assert.ok((await reversePayment(db, A, p.value.paymentId, "erreur", now)).ok)
    const line = await db.invoiceLine.findFirstOrThrow({ where: { invoiceId: ids.inv, designation: "Finitions" } })
    const cn = await createPartialCreditNote(db, A, ids.inv, { kind: "LINES", items: [{ lineId: line.id, quantityHundredths: BigInt(100) }] }, "geste commercial", now)
    assert.ok(cn.ok)
    const report = await postMissingDocuments(db, A)
    assert.equal(report.errors.length, 0, JSON.stringify(report.errors)); assert.equal(report.posted, 2) // contre-passation + avoir
    const again = await postMissingDocuments(db, A)
    assert.equal(again.posted, 0); assert.equal(again.existing, 4)
    assert.equal(await balance(A, "411000"), BigInt(131000 - 11000)) // 1 310 − avoir 110 ; paiement annulé
    assert.equal(await balance(A, "512000"), BigInt(0))
    const vt = await db.accountingJournal.findFirstOrThrow({ where: { companyId: "coA", code: "VT" } })
    assert.deepEqual(await db.$transaction((tx) => verifyChain(tx, A, vt.id)), { ok: true, checked: 2 })
  })
})

describe("Tableau de bord, TVA, FEC", () => {
  it("tableau de bord : société A seulement ; B n'y voit rien", async () => {
    await issued(B, "wB", [{ designation: "B", quantity: "1", unitPrice: "500", vatRate: "20" }])
    const a = await accountingDashboard(db, A, now, "DEBITS")
    const b = await accountingDashboard(db, B, now, "DEBITS")
    assert.equal(a.revenueMonthHTCents, BigInt(110000 - 10000)); assert.equal(a.revenueYearHTCents, a.revenueMonthHTCents); assert.equal(a.unpaid.count, 1)
    assert.equal(b.revenueMonthHTCents, BigInt(50000)); assert.equal(b.unpaid.count, 1)
    assert.equal(a.revenue12Months.length, 12); assert.equal(a.revenue12Months.at(-1)?.htCents, a.revenueMonthHTCents)
  })
  it("TVA : débits (pièces émises, avoir déduit) vs encaissements (prorata des paiements) ; déclaration unique par période", async () => {
    const d = await computeVat(db, A, D("2026-03-01"), D("2026-03-31"), "DEBITS")
    assert.equal(d.collectedCents, BigInt(21000 - 1000)); assert.deepEqual(d.collected.map((r) => [r.vatRateBp, r.vatCents]), [[1000, BigInt(0)], [2000, BigInt(20000)]])
    const p = await recordPayment(db, A, ids.inv, { amountCents: BigInt(60000), method: "CHECK", paidAt: now, reference: null, notes: null }, now)
    assert.ok(p.ok)
    const e = await computeVat(db, A, D("2026-03-01"), D("2026-03-31"), "ENCAISSEMENTS")
    // P1-02 + R1 : encaissements = mouvements de trésorerie (+31 000, −31 000, +60 000) alloués sur la facture NETTE de l'avoir ciblé
    // (Finitions 100 HT @10 % annulée ⇒ net 120 000 TTC : base 100 000 @20 %, TVA 20 000 ; plus rien au taux 10 %) :
    // 5 167 − 5 167 + arrondi(60 000 × 20 000 / 120 000) = 10 000 @20 % ; 0 @10 % (poste annulé : aucune TVA collectée pour lui).
    assert.equal(e.collectedCents, BigInt(10000)); assert.deepEqual(e.collected.map((r) => [r.vatRateBp, r.vatCents]), [[2000, BigInt(10000)]]); assert.equal(e.payments, 3); assert.equal(e.documents, 1)
    setBillingClockForTests(() => new Date("2026-06-15T10:00:00Z")) // une déclaration ne se fige qu'après la fin de la période (C1)
    const decl = await declareVat(db, A, D("2026-03-01"), D("2026-03-31"), "DEBITS")
    assert.ok(decl.ok && decl.value.dueCents === BigInt(20000), JSON.stringify(decl, (_, x) => (typeof x === "bigint" ? x.toString() : x)))
    assert.equal((await declareVat(db, A, D("2026-03-01"), D("2026-03-31"), "DEBITS")).ok, false)
    setBillingClockForTests(() => now)
    assert.equal(await db.vatDeclaration.count({ where: { companyId: "coB" } }), 0)
  })
  it("FEC : 18 colonnes, écritures validées seulement, ordre chronologique, nom SIRENFECAAAAMMJJ.txt, équilibré", async () => {
    const fy = await db.fiscalYear.findFirstOrThrow({ where: { companyId: "coA" } })
    const fec = await buildFec(db, A, fy.id)
    assert.ok(fec); if (!fec) return
    assert.equal(fec.filename, "123456789FEC20261231.txt"); assert.equal(fec.sirenMissing, false)
    const rows = fec.content.trim().split("\r\n")
    assert.equal(rows[0].split("|").length, 18); assert.ok(rows.every((r) => r.split("|").length === 18)); assert.equal(fec.debitCents, fec.creditCents); assert.equal(fec.lines, await db.journalEntryLine.count({ where: { companyId: "coA", entry: { status: "VALIDATED" } } }))
    assert.ok(rows.some((r) => r.startsWith("VT|Ventes|1|20260310|411000|Clients|||FAC-2026-0001|20260310|")), rows.slice(0, 4).join("\n"))
    assert.ok(rows.slice(1).every((r, i, a) => i === 0 || a[i - 1].split("|")[3] <= r.split("|")[3]), "ordre chronologique")
    assert.equal(await buildFec(db, B, fy.id), null)
  })
})

describe("Banque et factures fournisseurs", () => {
  it("import CSV : relevé unique (sha256), lignes uniques (empreinte) ; rapprochement auto ⇒ paiement unique ; manuel plafonné ; B isolée", async () => {
    const open = await issued(A, "wA", [{ designation: "Ouverte", quantity: "1", unitPrice: "200", vatRate: "20" }])
    const csv = `Date;Libellé;Montant;Référence\n12/03/2026;VIR CLIENT ${(await db.invoice.findUniqueOrThrow({ where: { id: open } })).number};240,00;X1\n12/03/2026;VIR INCONNU;99,99;X2\n13/03/2026;PRLV FOURNISSEUR;-300,00;X3\n`
    const m = { date: 0, label: 1, amount: 2, reference: 3, headerRows: 1 }
    const i1 = await importBankStatement(db, A, csv, "releve.csv", m)
    assert.ok(i1.ok && i1.value.imported === 3)
    assert.deepEqual(await importBankStatement(db, A, csv, "releve.csv", m), { ok: false, error: "Ce relevé a déjà été importé." })
    const i2 = await importBankStatement(db, A, csv + "14/03/2026;AUTRE;1,00;X4\n", "releve2.csv", m)
    // R4 : sans identifiant bancaire, les 3 lignes déjà connues d'un relevé antérieur sont des COLLISIONS conservées (à résoudre), pas des doublons certains.
    assert.ok(i2.ok && i2.value.imported === 1 && i2.value.duplicates === 0 && i2.value.collisions === 3, JSON.stringify(i2))
    delete process.env.BILLING_COMPLETE_ENABLED
    const off = await autoReconcile(db, A)
    assert.equal(off.matched, 0, "sans drapeau C2 : aucun paiement créé par le rapprochement")
    process.env.BILLING_COMPLETE_ENABLED = "true"
    const r = await autoReconcile(db, A)
    assert.equal(r.matched, 1); assert.equal(await db.invoicePayment.count({ where: { invoiceId: open } }), 1)
    assert.equal((await db.invoice.findUniqueOrThrow({ where: { id: open } })).status, "PAID")
    const again = await autoReconcile(db, A); assert.equal(again.matched, 0)
    const pending = await db.bankTransaction.findFirstOrThrow({ where: { companyId: "coA", status: "PENDING", amountCents: BigInt(9999), collisionOfId: null } })
    const manual = await matchTransaction(db, A, pending.id, { invoiceId: ids.inv })
    assert.equal(manual.ok, true)
    assert.equal(await db.bankTransaction.count({ where: { companyId: "coB" } }), 0)
    assert.deepEqual(await matchTransaction(db, B, pending.id, { ignore: true }), { ok: false, error: "Opération bancaire introuvable." })
  })
  it("facture fournisseur : fichier (signature, doublon), OCR injecté, validation idempotente ⇒ fournisseur par SIRET + écriture HA ; rapprochement débit", async () => {
    const fake: OcrExtraction = { supplier: "Fournisseur Z", siret: "11111111100011", invoiceNumber: "FZ-1", date: "2026-03-05", totalHTCents: BigInt(25000), vatCents: BigInt(5000), totalTTCCents: BigInt(30000), vatRateBp: 2000, category: "services", confidence: { supplier: 0.9 }, amountsAdjusted: false, rawText: "{}" }
    setOcrProviderForTests({ name: "fake", extract: async () => fake })
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("fake-png")])
    assert.equal((await storeSupplierFile(db, A, Buffer.from("GIF89a..."), "x.gif")).ok, false)
    const f = await storeSupplierFile(db, A, png, "facture.png"); assert.ok(f.ok); if (!f.ok) return
    // Même fichier non encore rattaché à une facture (formulaire abandonné) : réutilisé, pas de blocage.
    const again = await storeSupplierFile(db, A, png, "facture.png")
    assert.ok(again.ok && again.value.duplicate && again.value.fileId === f.value.fileId)
    const ocr = await extractSupplierInvoice(db, A, f.value.fileId); assert.ok(ocr.ok)
    assert.equal((await extractSupplierInvoice(db, B, f.value.fileId)).ok, false)
    const c = await createSupplierInvoice(db, A, { supplierName: fake.supplier!, siret: fake.siret, number: "FZ-1", date: D("2026-03-05"), dueDate: null, totalHTCents: BigInt(25000), vatCents: BigInt(5000), totalTTCCents: BigInt(30000), vatRateBp: 2000, category: "services", expenseAccountId: null, notes: null }, { fileId: f.value.fileId, ocr: fake })
    assert.ok(c.ok); if (!c.ok) return
    assert.deepEqual(await storeSupplierFile(db, A, png, "facture.png"), { ok: false, error: "Ce fichier a déjà été importé." })
    // Écart au-delà de l'arrondi toléré (2 c) : refusé. Un écart de 1-2 c est accepté (tests/accounting/c5/supplier-amounts.test.ts).
    assert.equal((await createSupplierInvoice(db, A, { supplierName: "x", siret: null, number: "n", date: now, dueDate: null, totalHTCents: BigInt(1), vatCents: BigInt(1), totalTTCCents: BigInt(10), vatRateBp: null, category: null, expenseAccountId: null, notes: null }, { fileId: null, ocr: null })).ok, false)
    const v1 = await validateSupplierInvoice(db, A, c.value.id); assert.ok(v1.ok); if (!v1.ok) return
    const v2 = await validateSupplierInvoice(db, A, c.value.id); assert.deepEqual(v2, v1)
    assert.equal(await db.supplier.count({ where: { companyId: "coA", siret: "11111111100011" } }), 1)
    const e = await db.journalEntry.findUniqueOrThrow({ where: { id: v1.value.entryId }, include: { lines: { include: { account: true } }, journal: true } })
    assert.equal(e.journal.code, "HA"); assert.equal(e.lines.find((l) => l.account.number === "604000")?.debitCents, BigInt(25000)); assert.equal(e.lines.find((l) => l.account.number === "445660")?.debitCents, BigInt(5000)); assert.equal(e.lines.find((l) => l.account.number === "401000")?.creditCents, BigInt(30000))
    assert.equal(await validateSupplierInvoice(db, B, c.value.id).then((r) => r.ok), false)
    const ded = await computeVat(db, A, D("2026-03-01"), D("2026-03-31"), "DEBITS")
    assert.equal(ded.deductibleCents, BigInt(5000))
    const prlv = await db.bankTransaction.findFirstOrThrow({ where: { companyId: "coA", status: "PENDING", amountCents: BigInt(-30000) } })
    assert.equal((await matchTransaction(db, A, prlv.id, { supplierInvoiceId: c.value.id })).ok, true)
    assert.ok((await db.supplierInvoice.findUniqueOrThrow({ where: { id: c.value.id } })).paidAt)
  })
  it("ticket TTC seul : l'extraction complète HT et TVA, et les champs estimés sont conservés pour la revue", async () => {
    const ticket: OcrExtraction = { supplier: "Le Bistrot du Port", siret: null, invoiceNumber: "T-12", date: "2026-03-06", totalHTCents: null, vatCents: null, totalTTCCents: BigInt(4800), vatRateBp: null, category: "restauration", confidence: {}, amountsAdjusted: false, rawText: "", postalCode: "13002" }
    setOcrProviderForTests({ name: "fake", extract: async () => ticket })
    const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from("ticket-restaurant")])
    const f = await storeSupplierFile(db, A, jpg, "ticket.jpg"); assert.ok(f.ok); if (!f.ok) return
    const ocr = await extractSupplierInvoice(db, A, f.value.fileId); assert.ok(ocr.ok); if (!ocr.ok) return
    // L'annuaire des entreprises n'est jamais interrogé en test : seul le calcul des montants s'applique.
    assert.equal(ocr.value.totalHTCents, BigInt(4364)); assert.equal(ocr.value.vatCents, BigInt(436)); assert.equal(ocr.value.vatRateBp, 1000)
    assert.equal(ocr.value.siret, null); assert.deepEqual(ocr.value.estimated, ["amounts", "vatRate"])
    const c = await createSupplierInvoice(db, A, { supplierName: "Le Bistrot du Port", siret: null, number: "T-12", date: D("2026-03-06"), dueDate: null, totalHTCents: BigInt(4364), vatCents: BigInt(436), totalTTCCents: BigInt(4800), vatRateBp: 1000, category: "restauration", expenseAccountId: null, notes: null }, { fileId: f.value.fileId, ocr: ocr.value })
    assert.ok(c.ok); if (!c.ok) return
    const row = await db.supplierInvoice.findUniqueOrThrow({ where: { id: c.value.id } })
    assert.equal(row.status, "PENDING")
    assert.deepEqual((row.ocrRaw as { estimated?: string[] }).estimated, ["amounts", "vatRate"])
    assert.equal((row.ocrRaw as Record<string, unknown>).postalCode, undefined)
  })
  it("doublon : même numéro et même TTC sous deux libellés de fournisseur ⇒ seconde validation refusée, une seule écriture", async () => {
    const mk = (supplierName: string, number: string, date: string, ttc = 520) => createSupplierInvoice(db, A, { supplierName, siret: null, number, date: D(date), dueDate: null, totalHTCents: BigInt(ttc - 87), vatCents: BigInt(87), totalTTCCents: BigInt(ttc), vatRateBp: 2000, category: "services", expenseAccountId: null, notes: null }, { fileId: null, ocr: null })
    const first = await mk("VINCI Autoroutes (Réseau Escota)", "12342687312 - 274", "2026-03-01"); assert.ok(first.ok); if (!first.ok) return
    const second = await mk("VINCI Autoroutes", "12342687312-274", "2026-03-04"); assert.ok(second.ok); if (!second.ok) return
    assert.ok((await validateSupplierInvoice(db, A, first.value.id)).ok)
    const refused = await validateSupplierInvoice(db, A, second.value.id)
    assert.equal(refused.ok, false); if (refused.ok) return
    assert.match(refused.error, /^Doublon/)
    // Refus = ROLLBACK complet : la pièce reste à valider, aucun fournisseur « VINCI Autoroutes » créé, aucune écriture.
    assert.equal((await db.supplierInvoice.findUniqueOrThrow({ where: { id: second.value.id } })).status, "PENDING")
    assert.equal(await db.supplier.count({ where: { companyId: A.companyId, name: "VINCI Autoroutes" } }), 0)
    // Même numéro mais autre montant : autre pièce, validée normalement.
    const other = await mk("VINCI Autoroutes", "12342687312 - 274", "2026-03-05", 1040); assert.ok(other.ok); if (!other.ok) return
    assert.ok((await validateSupplierInvoice(db, A, other.value.id)).ok)
    // Deux validations simultanées du même document sous deux libellés : une seule passe.
    const x = await mk("TOTAL", "TK-77", "2026-03-06", 506); const y = await mk("TotalEnergies", "TK-77", "2026-03-06", 506); assert.ok(x.ok && y.ok); if (!x.ok || !y.ok) return
    const race = await Promise.all([validateSupplierInvoice(db, A, x.value.id), validateSupplierInvoice(db, A, y.value.id)])
    assert.equal(race.filter((r) => r.ok).length, 1)
  })
  it("annulation d'une facture validée : contre-passation équilibrée, pièce conservée, doublon libéré ; refus si réglée, imputée, TVA déclarée, autre société", async () => {
    const mk = (supplierName: string, number: string, date: string, ttc = 1200) => createSupplierInvoice(db, A, { supplierName, siret: null, number, date: D(date), dueDate: null, totalHTCents: BigInt(ttc - 200), vatCents: BigInt(200), totalTTCCents: BigInt(ttc), vatRateBp: 2000, category: "services", expenseAccountId: null, notes: "Ticket caisse", }, { fileId: null, ocr: null })
    const [b401, b44566] = [await balance(A, "401000"), await balance(A, "445660")]
    const first = await mk("ESCOTA", "AN-1", "2026-02-10"); const twin = await mk("Escota SA", "AN-1", "2026-02-10"); assert.ok(first.ok && twin.ok); if (!first.ok || !twin.ok) return
    const v = await validateSupplierInvoice(db, A, first.value.id); assert.ok(v.ok); if (!v.ok) return
    assert.equal((await validateSupplierInvoice(db, A, twin.value.id)).ok, false) // doublon tant que la première est validée
    // Refus : motif absent, autre société, pièce non validée.
    assert.equal((await cancelSupplierInvoice(db, A, first.value.id, "  ")).ok, false)
    assert.equal((await cancelSupplierInvoice(db, B, first.value.id, "doublon")).ok, false)
    assert.equal((await cancelSupplierInvoice(db, A, twin.value.id, "doublon")).ok, false)
    // Refus : réglée ; imputée à un chantier. La pièce reste validée, aucune contre-passation.
    await db.supplierInvoice.update({ where: { id: first.value.id }, data: { paidAt: D("2026-02-20") } })
    const paid = await cancelSupplierInvoice(db, A, first.value.id, "doublon"); assert.equal(paid.ok, false); if (!paid.ok) assert.match(paid.error, /réglée/)
    await db.supplierInvoice.update({ where: { id: first.value.id }, data: { paidAt: null } })
    const alloc = await db.supplierInvoiceAllocation.create({ data: { companyId: "coA", supplierInvoiceId: first.value.id, worksiteId: "wA", nature: "OTHER", amountHTCents: BigInt(1000), createdById: "admA" } })
    const allocated = await cancelSupplierInvoice(db, A, first.value.id, "doublon"); assert.equal(allocated.ok, false); if (!allocated.ok) assert.match(allocated.error, /imputation/)
    await db.supplierInvoiceAllocation.update({ where: { id: alloc.id }, data: { cancelledAt: now, cancelledById: "admA" } })
    assert.equal((await db.supplierInvoice.findUniqueOrThrow({ where: { id: first.value.id } })).status, "VALIDATED")
    assert.equal(await db.journalEntry.count({ where: { companyId: "coA", reversalOfId: v.value.entryId } }), 0)
    // Annulation : statut, date de validation conservée, motif ajouté aux notes, écriture miroir validée au jour de l'annulation.
    const c = await cancelSupplierInvoice(db, A, first.value.id, "doublon du ticket AN-1"); assert.ok(c.ok); if (!c.ok) return
    const row = await db.supplierInvoice.findUniqueOrThrow({ where: { id: first.value.id } })
    assert.equal(row.status, "REJECTED"); assert.ok(row.validatedAt); assert.equal(row.notes, "Ticket caisse\nAnnulation : doublon du ticket AN-1")
    const rev = await db.journalEntry.findFirstOrThrow({ where: { companyId: "coA", reversalOfId: v.value.entryId }, include: { lines: true } })
    assert.equal(rev.id, c.value.reversalEntryId); assert.equal(rev.status, "VALIDATED"); assert.equal(rev.entryDate.toISOString().slice(0, 10), "2026-03-10")
    const orig = await db.journalEntry.findUniqueOrThrow({ where: { id: v.value.entryId }, include: { lines: true } })
    assert.equal(orig.status, "VALIDATED") // l'écriture d'origine n'est ni modifiée ni supprimée
    const sum = (ls: { debitCents: bigint; creditCents: bigint }[], k: "debitCents" | "creditCents") => ls.reduce((t, l) => t + l[k], BigInt(0))
    assert.equal(sum(rev.lines, "debitCents"), sum(orig.lines, "creditCents")); assert.equal(sum(rev.lines, "creditCents"), sum(orig.lines, "debitCents")); assert.equal(sum(rev.lines, "debitCents"), BigInt(1200))
    assert.equal(await balance(A, "401000"), b401); assert.equal(await balance(A, "445660"), b44566)
    assert.equal((await db.$transaction((tx) => verifyChain(tx, A, rev.journalId))).ok, true)
    assert.equal(await db.historyLog.count({ where: { companyId: "coA", entityType: "SupplierInvoice", entityId: first.value.id, detail: { contains: "annulée" } } }), 1)
    // Seconde annulation refusée, une seule contre-passation ; la pièce jumelle n'est plus un doublon.
    assert.equal((await cancelSupplierInvoice(db, A, first.value.id, "encore")).ok, false)
    assert.equal(await db.journalEntry.count({ where: { companyId: "coA", reversalOfId: v.value.entryId } }), 1)
    assert.ok((await validateSupplierInvoice(db, A, twin.value.id)).ok)
    // TVA déjà déclarée (mars 2026) : refus, régularisation hors application.
    const march = await mk("Péage Mars", "AN-2", "2026-03-15"); assert.ok(march.ok); if (!march.ok) return
    assert.ok((await validateSupplierInvoice(db, A, march.value.id)).ok)
    const late = await cancelSupplierInvoice(db, A, march.value.id, "erreur"); assert.equal(late.ok, false); if (!late.ok) assert.match(late.error, /déjà déclarée/)
    assert.equal((await db.supplierInvoice.findUniqueOrThrow({ where: { id: march.value.id } })).status, "VALIDATED")
  })
})

describe("IA : accord de l'utilisateur et interrupteur de la société avant la lecture automatique", () => {
  it("sans accord ou société coupée : aucune lecture, message lisible", async () => {
    const fake: OcrExtraction = { supplier: "IA", siret: null, invoiceNumber: "IA-1", date: "2026-03-06", totalHTCents: BigInt(100), vatCents: BigInt(20), totalTTCCents: BigInt(120), vatRateBp: 2000, category: "services", confidence: {}, amountsAdjusted: false, rawText: "{}" }
    let calls = 0
    setOcrProviderForTests({ name: "fake", extract: async () => { calls++; return fake } })
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("ia-consent-png")])
    const f = await storeSupplierFile(db, A, png, "ia.png"); assert.ok(f.ok); if (!f.ok) return
    await db.user.update({ where: { id: "admA" }, data: { aiConsentAt: null } })
    const noConsent = await extractSupplierInvoice(db, A, f.value.fileId)
    assert.equal(noConsent.ok, false); if (!noConsent.ok) assert.match(noConsent.error, /Mon profil/)
    await db.user.update({ where: { id: "admA" }, data: { aiConsentAt: new Date() } })
    await db.companySettings.upsert({ where: { companyId: "coA" }, create: { companyId: "coA", aiEnabled: false }, update: { aiEnabled: false } })
    const off = await extractSupplierInvoice(db, A, f.value.fileId)
    assert.equal(off.ok, false); if (!off.ok) assert.match(off.error, /désactivées pour votre société/)
    await db.companySettings.update({ where: { companyId: "coA" }, data: { aiEnabled: true } })
    assert.equal(calls, 0, "aucun envoi à la lecture automatique tant que l'accès est refusé")
    assert.equal((await extractSupplierInvoice(db, A, f.value.fileId)).ok, true)
    assert.equal(calls, 1)
  })
})
