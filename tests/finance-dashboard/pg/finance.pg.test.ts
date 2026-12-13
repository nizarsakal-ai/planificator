/**
 * Tableau de bord financier lu sur une base PostgreSQL JETABLE migrée (DATABASE_URL). Factures natives produites par
 * les VRAIS services de facturation (émission, paiement, avoir partiel) ; factures importées, facture fournisseur,
 * chantier et tâche insérés en SQL (données synthétiques). Vérifie : parts exactes (somme = facturé), avoirs rattachés
 * et non rattachés, statuts importés, dépenses validées seules, listes « à ce jour », isolation entre sociétés.
 */
import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import { PrismaClient } from "@prisma/client"
import { RecordingMailer, setBillingMailerForTests } from "@/lib/billing/mail/mailer"
import { recordPayment } from "@/lib/billing/invoices/invoice.service"
import { createPartialCreditNote } from "@/lib/billing/invoices/credit-note.service"
import { rangeOf, splitTotal } from "@/lib/finance-dashboard/finance.core"
import { activeWorksites, financeReport, lateTasks, pendingQuotes, unpaidSummary } from "@/lib/finance-dashboard/queries"
import { A, B, D, NOW, seedCompanies, useTestClock } from "../../billing/fix/pg/helpers"
import { acceptedQuote, issuedInvoice, type QuoteLineForm } from "../../billing/fix/pg/fixtures"

const db = new PrismaClient()
const YEAR = rangeOf("2026-01", "2026-12")
const TODAY = D("2026-12-13")
const c = (euros: number) => BigInt(Math.round(euros * 100))
const line = (designation: string, unitPrice: string) => ({ designation, quantity: "1", unitPrice, vatRate: "20" }) as QuoteLineForm
const ids: Record<string, string> = {}

async function imported(id: string, kind: "INVOICE" | "CREDIT_NOTE", status: string, ttc: number, opts: { due?: string; creditsImported?: string; creditsNative?: string } = {}) {
  const ht = Math.round((ttc / 1.2) * 100)
  await db.$executeRawUnsafe(
    `INSERT INTO imported_invoices(id,"companyId","batchId",kind,"sourceSystem",status,number,"numberKey","clientId","issueDate","dueDate","totalHTCents","vatCents","totalTTCCents","creditedImportedInvoiceId","creditedInvoiceId","contentHash","createdById","updatedAt")
     VALUES ($1,'coA','batchA',$2::"ImportedDocumentKind",'OTHER',$3::"ImportedDocumentStatus",$1,$1,'clA','2026-02-15'::date,$4::date,$5,$6,$7,$8,$9,$1,'admA',now())`,
    id, kind, status, opts.due ?? null, BigInt(ht), BigInt(Math.round(ttc * 100) - ht), BigInt(Math.round(ttc * 100)), opts.creditsImported ?? null, opts.creditsNative ?? null,
  )
}

before(async () => {
  useTestClock()
  setBillingMailerForTests(new RecordingMailer())
  await seedCompanies(db)
  // Factures natives (vrais services), émises le 10/03/2026.
  ids.paidPart = await issuedInvoice(db, A, "wA", [line("Pose", "1000.00")]) // 1 200 TTC, 300 payés
  const p = await recordPayment(db, A, ids.paidPart, { amountCents: c(300), method: "TRANSFER", paidAt: NOW, reference: null, notes: null }, NOW)
  assert.ok(p.ok, p.ok ? "" : p.error)
  ids.credited = await issuedInvoice(db, A, "wA", [line("Dépose", "500.00")]) // 600 TTC, avoir partiel 100 HT (120 TTC)
  const cn = await createPartialCreditNote(db, A, ids.credited, { kind: "AMOUNT_HT", cents: c(100) }, "Remise", NOW)
  assert.ok(cn.ok, cn.ok ? "" : cn.error)
  await acceptedQuote(db, A, "wA", [line("Devis accepté", "250.00")])
  // Société B : jamais visible chez A.
  await issuedInvoice(db, B, "wB", [line("Autre société", "9999.00")])
  // Factures importées (historique d'un autre logiciel), émises le 15/02/2026.
  await db.$executeRawUnsafe(`INSERT INTO invoice_import_batches(id,"companyId","sourceSystem",status,rows,"createdById","updatedAt") VALUES ('batchA','coA','OTHER','COMMITTED','[]'::jsonb,'admA',now())`)
  await imported("I-PAYEE", "INVOICE", "PAID", 500)
  await imported("I-RETARD", "INVOICE", "OVERDUE", 240)
  await imported("I-PARTIELLE", "INVOICE", "PARTIALLY_PAID", 360)
  await imported("I-ANNULEE", "INVOICE", "CANCELLED", 999)
  await imported("I-EMISE-ECHUE", "INVOICE", "ISSUED", 120, { due: "2026-03-01" })
  await imported("AV-RATTACHE", "CREDIT_NOTE", "ISSUED", 40, { creditsImported: "I-RETARD" })
  await imported("AV-LIBRE", "CREDIT_NOTE", "ISSUED", 60)
  // Dépenses : une validée comptée, une en attente ignorée.
  await db.$executeRawUnsafe(`INSERT INTO supplier_invoices(id,"companyId","supplierName",number,date,"totalHTCents","vatCents","totalTTCCents",status,"createdById","updatedAt") VALUES
    ('sfA1','coA','Fournisseur','F1','2026-04-01',70000,14000,84000,'VALIDATED','admA',now()),('sfA2','coA','Fournisseur','F2','2026-04-02',50000,10000,60000,'PENDING','admA',now())`)
  // Chantier en cours dont la fin est passée ; tâche échue non terminée ; tâche échue terminée.
  await db.$executeRawUnsafe(`UPDATE worksites SET status='IN_PROGRESS', "startDate"='2026-11-01', "endDate"='2026-12-01' WHERE id='wA'`)
  await db.$executeRawUnsafe(`INSERT INTO tasks(id,"companyId",title,status,"dueDate","createdById","updatedAt") VALUES
    ('tLate','coA','Relancer le client','TODO','2026-12-10T09:00:00Z','admA',now()),('tDone','coA','Déjà faite','DONE','2026-12-01T09:00:00Z','admA',now()),
    ('tB','coB','Autre société','TODO','2026-12-01T09:00:00Z','admB',now())`)
})
after(() => { setBillingMailerForTests(null); return db.$disconnect() })

describe("tableau de bord financier sur PostgreSQL", () => {
  it("rapport de l'année : parts exactes, avoirs, statuts importés, société B absente", async () => {
    const credited = await db.invoice.findUniqueOrThrow({ where: { id: ids.credited }, select: { dueDate: true } })
    const paidPart = await db.invoice.findUniqueOrThrow({ where: { id: ids.paidPart }, select: { dueDate: true, totalTTC: true } })
    assert.equal(paidPart.totalTTC.toFixed(2), "1200.00")
    const r = await financeReport(db, "coA", YEAR, "mois", TODAY)
    // Natives : 1 200 (300 payés, 900 restants) + 600 − 120 d'avoir = 480 restants. Échéances ⇒ en retard si passées au 13/12.
    const nativeLate = (paidPart.dueDate && paidPart.dueDate < TODAY ? c(900) : c(0)) + (credited.dueDate && credited.dueDate < TODAY ? c(480) : c(0))
    // Importées : payée 500 ; en retard 240 − 40 = 200 ; partielle 360 à vérifier ; émise échue 120 en retard ; annulée exclue.
    assert.equal(r.split.paid, c(300 + 500))
    assert.equal(r.split.unknown, c(360))
    assert.equal(r.split.overdue, nativeLate + c(200 + 120))
    assert.equal(splitTotal(r.split), r.billedTTC)
    assert.equal(r.billedTTC, c(1200 + 480 + 500 + 200 + 360 + 120))
    assert.equal(r.creditsTTC, c(120 + 40))
    assert.equal(r.unlinkedCreditsTTC, c(60))
    assert.equal(r.revenueTTC, r.billedTTC - c(60))
    assert.equal(r.expensesHT, c(700))
    assert.equal(r.quotes.accepted, 1)
    assert.equal(r.series[1].paid + r.series[1].overdue + r.series[1].unknown + r.series[1].upcoming, c(500 + 200 + 360 + 120), "février = importées")
  })

  it("impayés à ce jour : factures échues avec reste dû, les plus récentes d'abord", async () => {
    const u = await unpaidSummary(db, "coA", TODAY)
    const numbers = u.latest.map((i) => i.number)
    assert.ok(numbers.includes("I-RETARD") && numbers.includes("I-EMISE-ECHUE"))
    assert.ok(!numbers.includes("I-PAYEE") && !numbers.includes("I-PARTIELLE") && !numbers.includes("I-ANNULEE"))
    assert.equal(u.latest.find((i) => i.number === "I-RETARD")?.remainingCents, c(200))
    assert.equal(u.totalCents, u.latest.reduce((t, i) => t + i.remainingCents, BigInt(0)))
    for (let k = 1; k < u.latest.length; k++) assert.ok(u.latest[k - 1].issueDate >= u.latest[k].issueDate)
  })

  it("devis en attente, chantiers en retard et tâches échues, bornés à la société", async () => {
    const q = await pendingQuotes(db, "coA")
    assert.equal(q.count, 0, "le seul devis est accepté")
    const w = await activeWorksites(db, "coA", TODAY)
    assert.deepEqual([w.count, w.lateCount, w.latest[0]?.id], [1, 1, "wA"])
    const t = await lateTasks(db, "coA", TODAY, new Date("2026-12-13T10:00:00Z"))
    assert.deepEqual(t.latest.map((k) => k.id), ["tLate"])
  })

  it("société B : uniquement ses propres pièces", async () => {
    const r = await financeReport(db, "coB", YEAR, "total", TODAY)
    assert.equal(r.billedTTC, c(9999 * 1.2))
    assert.equal(r.expensesHT, c(0))
    assert.equal((await unpaidSummary(db, "coB", TODAY)).latest.some((i) => i.number.startsWith("I-")), false)
  })
})
