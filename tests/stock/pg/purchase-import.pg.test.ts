/**
 * Achats, import d'une facture fournisseur, sur une base PostgreSQL JETABLE migrée (jamais une base réelle) :
 * facture en attente + commande reçue + stock + fiches Matériel ; atomicité (un refus n'écrit rien) ; doublons refusés ;
 * isolation entre deux entreprises.
 * Exécution : TEST_PG_ADMIN_URL=postgresql://postgres@127.0.0.1:5432/postgres \
 *   sh tests/billing/pg/with-disposable-db.sh achat_import npm run test:stock:import:pg
 */
import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import { PrismaClient } from "@prisma/client"
import { EVENT_STOCK_ARTICLES } from "@/components/equipment/event-catalog"
import { storeSupplierFile, type SupplierInvoiceInput } from "@/lib/accounting/c5/supplier-invoice.service"
import { PURCHASE_IMPORT_ERRORS, importPurchaseFromInvoice, type PurchaseImportInput } from "@/lib/stock/purchase-import.service"
import * as svc from "@/lib/stock/stock.service"

process.env.STOCK_PURCHASING_ENABLED = "true"
process.env.EQUIPMENT_RENTAL_ENABLED = "true"

const db = new PrismaClient()
const A = { companyId: "coA", userId: "uA" }
const B = { companyId: "coB", userId: "uB" }
let whA = "", whB = ""

const level = async (warehouseId: string, articleId: string) =>
  (await db.stockLevel.findFirst({ where: { warehouseId, articleId }, select: { quantityMilli: true } }))?.quantityMilli ?? 0
const invoice = (number: string, over: Partial<SupplierInvoiceInput> = {}): SupplierInvoiceInput => ({
  supplierName: "Outillage Pro", siret: null, number, date: new Date("2026-12-01T00:00:00.000Z"), dueDate: null,
  totalHTCents: BigInt(100000), vatCents: BigInt(20000), totalTTCCents: BigInt(120000), vatRateBp: 2000, category: "marchandises", expenseAccountId: null, notes: null, ...over,
})
const input = (number: string, lines: PurchaseImportInput["lines"], over: Partial<PurchaseImportInput> = {}): PurchaseImportInput => ({ invoice: invoice(number), fileId: null, ocr: null, warehouseId: whA, worksiteId: null, lines, ...over })
const counts = async () => ({
  invoices: await db.supplierInvoice.count(), orders: await db.purchaseOrder.count(), receipts: await db.goodsReceipt.count(), movements: await db.stockMovement.count(),
  suppliers: await db.supplier.count(), articles: await db.article.count(), equipment: await db.equipment.count(), audits: await db.historyLog.count(),
})

before(async () => {
  for (const sqlText of [
    `INSERT INTO companies(id,name,slug,"updatedAt") VALUES ('coA','A','a',now()),('coB','B','b',now())`,
    `INSERT INTO users(id,email,password,"updatedAt") VALUES ('uA','a@x.test','x',now()),('uB','b@x.test','x',now())`,
    `INSERT INTO articles(id,"companyId",designation,unit,"unitPrice","updatedAt") VALUES ('artA','coA','Ciment 25 kg','sac',8.50,now()),('artB','coB','Article B','u',1,now())`,
    `INSERT INTO suppliers(id,"companyId",name,active,"updatedAt") VALUES ('supOff','coA','Fournisseur fermé',false,now())`,
  ]) await db.$executeRawUnsafe(sqlText)
  const a = await svc.createWarehouse(db, A, { name: "Dépôt central" }); assert.ok(a.ok); whA = a.value.id
  const b = await svc.createWarehouse(db, B, { name: "Dépôt B" }); assert.ok(b.ok); whB = b.value.id
})
after(() => db.$disconnect())

describe("import d'une facture d'achat", () => {
  it("facture en attente, commande reçue liée à la facture, stock entré, article créé, fiches Matériel", async () => {
    const r = await importPurchaseFromInvoice(db, A, input("FA-100", [
      { kind: "article", articleId: "artA", designation: "Ciment 25 kg", quantityMilli: 12000, unitPriceCents: 850 },
      { kind: "new", designation: "Câble  HO7 3G2,5", quantityMilli: 2500, unitPriceCents: 1200 },
      { kind: "equipment", designation: "Perceuse à percussion 18 V", quantityMilli: 2000, unitPriceCents: 12990 },
      { kind: "none", designation: "Frais de port", quantityMilli: 1000, unitPriceCents: 1500 },
    ]))
    assert.ok(r.ok, r.ok ? "" : r.error)
    assert.equal(r.value.stockLines, 2); assert.equal(r.value.equipmentCreated, 2); assert.equal(r.value.equipmentFailed, 0)

    const inv = await db.supplierInvoice.findUniqueOrThrow({ where: { id: r.value.supplierInvoiceId } })
    assert.equal(inv.status, "PENDING", "la validation comptable reste humaine")
    assert.equal(inv.validatedAt, null)
    const supplier = await db.supplier.findFirstOrThrow({ where: { companyId: "coA", name: "Outillage Pro" } })
    assert.equal(inv.supplierId, supplier.id)
    assert.equal(await db.journalEntry.count({ where: { companyId: "coA" } }), 0, "aucune écriture comptable à l'import")

    const order = await db.purchaseOrder.findUniqueOrThrow({ where: { id: r.value.orderId }, include: { lines: { orderBy: { position: "asc" } }, receipts: true } })
    assert.equal(order.status, "RECEIVED"); assert.ok(order.orderedAt); assert.equal(order.supplierId, supplier.id)
    assert.equal(order.totalHTCents, BigInt(12 * 850 + 3000 + 2 * 12990 + 1500))
    assert.deepEqual(order.lines.map((l) => [l.quantityMilli, l.receivedMilli]), [[12000, 12000], [2500, 2500], [2000, 2000], [1000, 1000]])
    assert.equal(order.receipts.length, 1); assert.equal(order.receipts[0].supplierInvoiceId, inv.id); assert.equal(order.receipts[0].number, r.value.receiptNumber)

    assert.equal(await level(whA, "artA"), 12000)
    const created = await db.article.findFirstOrThrow({ where: { companyId: "coA", designation: "Câble HO7 3G2,5" } })
    assert.equal(created.unitPrice.toFixed(2), "12.00"); assert.equal(order.lines[1].articleId, created.id)
    assert.equal(await level(whA, created.id), 2500)
    assert.equal(order.lines[2].articleId, null); assert.equal(order.lines[3].articleId, null)
    assert.equal(await db.stockMovement.count({ where: { companyId: "coA", type: "RECEIPT" } }), 2)

    const fiches = await db.equipment.findMany({ where: { companyId: "coA" }, orderBy: { number: "asc" } })
    assert.equal(fiches.length, 2)
    for (const f of fiches) {
      assert.equal(f.name, "Perceuse à percussion 18 V"); assert.equal(f.ownership, "OWNED"); assert.equal(f.status, "AVAILABLE"); assert.equal(f.warehouseId, whA)
      assert.match(f.notes ?? "", /Outillage Pro, facture FA-100 du 01\/12\/2026 \(commande CA-\d{4}-0001\), prix unitaire HT 129,90/)
    }
    assert.notEqual(fiches[0].number, fiches[1].number)
  })

  it("article du catalogue suivi à l'unité : une fiche Matériel par unité reçue, stock aligné sur les fiches", async () => {
    const item = EVENT_STOCK_ARTICLES.find((a) => a.tracked)!
    const articleId = await svc.ensureEventArticle(db, A, item)
    const before = await db.equipment.count({ where: { companyId: "coA" } })
    const r = await importPurchaseFromInvoice(db, A, input("FA-101", [{ kind: "article", articleId, designation: item.designation, quantityMilli: 3000, unitPriceCents: 45000 }]))
    assert.ok(r.ok, r.ok ? "" : r.error)
    assert.equal(r.value.equipmentCreated, 3)
    assert.equal(await db.equipment.count({ where: { companyId: "coA" } }), before + 3)
    assert.equal(await level(whA, articleId), 3000)
  })

  it("second import d'une ligne « créer l'article » de même désignation : l'article existant est repris", async () => {
    const before = await db.article.count({ where: { companyId: "coA" } })
    const r = await importPurchaseFromInvoice(db, A, input("FA-102", [{ kind: "new", designation: "câble ho7 3g2,5", quantityMilli: 1000, unitPriceCents: 1300 }]))
    assert.ok(r.ok, r.ok ? "" : r.error)
    assert.equal(await db.article.count({ where: { companyId: "coA" } }), before)
    const a = await db.article.findFirstOrThrow({ where: { companyId: "coA", designation: "Câble HO7 3G2,5" } })
    assert.equal(await level(whA, a.id), 3500)
    assert.equal(a.unitPrice.toFixed(2), "12.00", "le prix de l'article existant n'est pas modifié")
  })
})

describe("refus : rien n'est écrit", () => {
  it("dépôt inconnu, article d'une autre entreprise, fournisseur désactivé, montants incohérents : ROLLBACK complet", async () => {
    const line = { kind: "article" as const, articleId: "artA", designation: "Ciment 25 kg", quantityMilli: 1000, unitPriceCents: 850 }
    const before = await counts()
    assert.equal((await importPurchaseFromInvoice(db, A, input("FA-200", [line], { warehouseId: whB }))).ok, false)
    assert.equal((await importPurchaseFromInvoice(db, A, input("FA-201", [{ ...line, articleId: "artB" }]))).ok, false)
    const off = await importPurchaseFromInvoice(db, A, input("FA-202", [line], { invoice: invoice("FA-202", { supplierName: "Fournisseur fermé" }) }))
    assert.deepEqual(off, { ok: false, error: "Le fournisseur « Fournisseur fermé » est désactivé : réactivez-le avant d'importer cet achat." })
    assert.equal((await importPurchaseFromInvoice(db, A, input("FA-203", [line], { invoice: invoice("FA-203", { totalTTCCents: BigInt(1) }) }))).ok, false)
    // Nouveau fournisseur + refus en fin de transaction : le fournisseur créé en début de transaction est annulé lui aussi.
    assert.equal((await importPurchaseFromInvoice(db, A, input("FA-204", [line], { warehouseId: whB, invoice: invoice("FA-204", { supplierName: "Jamais créé" }) }))).ok, false)
    assert.deepEqual(await counts(), before)
    assert.equal(await level(whA, "artA"), 12000)
  })

  it("lignes invalides refusées avant toute écriture", async () => {
    const before = await counts()
    assert.deepEqual(await importPurchaseFromInvoice(db, A, input("FA-210", [])), { ok: false, error: PURCHASE_IMPORT_ERRORS.noLines })
    assert.equal((await importPurchaseFromInvoice(db, A, input("FA-211", [{ kind: "equipment", designation: "Scie", quantityMilli: 1500, unitPriceCents: 100 }]))).ok, false)
    assert.deepEqual(await counts(), before)
  })

  it("même fichier importé deux fois : le second import est refusé, sans second achat", async () => {
    const file = await storeSupplierFile(db, A, Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.from("facture FA-300")]), "fa-300.pdf")
    assert.ok(file.ok)
    const line = { kind: "none" as const, designation: "Prestation", quantityMilli: 1000, unitPriceCents: 100000 }
    const first = await importPurchaseFromInvoice(db, A, input("FA-300", [line], { fileId: file.value.fileId }))
    assert.ok(first.ok, first.ok ? "" : first.error)
    const before = await counts()
    const again = await importPurchaseFromInvoice(db, A, input("FA-300-bis", [line], { fileId: file.value.fileId }))
    assert.equal(again.ok, false)
    assert.deepEqual(await counts(), before)
  })

  it("facture déjà validée en comptabilité (même numéro, même fournisseur, même montant) : import refusé", async () => {
    const supplier = await db.supplier.findFirstOrThrow({ where: { companyId: "coA", name: "Outillage Pro" } })
    await db.supplierInvoice.create({ data: { companyId: "coA", supplierId: supplier.id, supplierName: "Outillage Pro", number: "FA-400", date: new Date("2026-11-01T00:00:00.000Z"), totalHTCents: BigInt(100000), vatCents: BigInt(20000), totalTTCCents: BigInt(120000), status: "VALIDATED", validatedAt: new Date(), validatedById: "uA", createdById: "uA" } })
    const before = await counts()
    const r = await importPurchaseFromInvoice(db, A, input("fa-400 ", [{ kind: "none", designation: "Prestation", quantityMilli: 1000, unitPriceCents: 100000 }]))
    assert.deepEqual(r, { ok: false, error: PURCHASE_IMPORT_ERRORS.duplicate })
    assert.deepEqual(await counts(), before)
  })
})

describe("isolation entre entreprises", () => {
  it("l'import de B ne voit ni le dépôt, ni les articles, ni les fournisseurs de A", async () => {
    const r = await importPurchaseFromInvoice(db, B, input("FA-100", [{ kind: "article", articleId: "artB", designation: "Article B", quantityMilli: 4000, unitPriceCents: 100 }], { warehouseId: whB }))
    assert.ok(r.ok, r.ok ? "" : r.error)
    const supplierB = await db.supplier.findFirstOrThrow({ where: { companyId: "coB", name: "Outillage Pro" } })
    const supplierA = await db.supplier.findFirstOrThrow({ where: { companyId: "coA", name: "Outillage Pro" } })
    assert.notEqual(supplierA.id, supplierB.id)
    assert.equal(await level(whB, "artB"), 4000)
    assert.equal(await level(whA, "artA"), 12000)
    assert.equal((await db.purchaseOrder.findUniqueOrThrow({ where: { id: r.value.orderId } })).companyId, "coB")
  })
})
