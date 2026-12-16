/**
 * Cautions du matériel sur une base PostgreSQL JETABLE migrée.
 * Exécution : sh tests/billing/pg/with-disposable-db.sh cautions npm run test:cautions:pg
 */
import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import { PrismaClient } from "@prisma/client"
import * as svc from "@/lib/equipment/equipment.service"
import * as dep from "@/lib/equipment/deposit.service"

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL requis (base PostgreSQL jetable migrée)")
const db = new PrismaClient()
const A = { companyId: "coA", userId: "uA" }, B = { companyId: "coB", userId: "uB" }
const now = new Date("2026-12-16T10:00:00Z")
const d = (day: number) => new Date(Date.UTC(2026, 11, day))
let bid = ""
const state = async (id: string) => { const l = await dep.listDeposits(db, "coA"); return [...l.open, ...l.settled].find((r) => r.id === id)?.state ?? null }
const book = async (first: number, last: number, cents: number | null) => {
  const r = await svc.createBooking(db, A, { equipmentId: "eq", firstDay: d(first), lastDay: d(last), worksiteId: "wA", depositCents: cents }, now)
  assert.ok(r.ok); return r.value.id
}
before(async () => {
  for (const id of ["A", "B"]) {
    await db.company.create({ data: { id: `co${id}`, name: id, slug: id.toLowerCase() } })
    await db.user.create({ data: { id: `u${id}`, email: `${id}@essai.test`, password: "x", role: "ADMIN", companyId: `co${id}` } })
  }
  await db.client.create({ data: { id: "cl", name: "Mairie", companyId: "coA" } })
  await db.worksite.create({ data: { id: "wA", name: "Fête", companyId: "coA", clientId: "cl", createdById: "uA" } })
  await db.equipment.create({ data: { id: "eq", companyId: "coA", number: "T-1", name: "Tente", category: "Tentes", ownership: "OWNED" } })
  bid = await book(16, 17, 50000)
})
after(() => db.$disconnect())

describe("cautions", () => {
  it("à recevoir, détenue, à rendre après le retour, puis soldée avec retenue", async () => {
    assert.equal(await state(bid), "TO_RECEIVE")
    assert.equal((await dep.receiveDeposit(db, A, bid, { method: "CHECK", on: d(16) }, now)).ok, true)
    assert.equal(await state(bid), "HELD"); assert.equal((await dep.listDeposits(db, "coA")).heldCents, 50000)
    assert.equal((await svc.checkoutBooking(db, A, bid, "GOOD", now)).ok, true)
    assert.equal((await dep.settleDeposit(db, A, bid, { retainedCents: 0, reason: "", on: d(16) }, now)).ok, false, "matériel encore sorti")
    assert.equal((await svc.returnBooking(db, A, bid, { condition: "DAMAGED" }, now)).ok, true)
    assert.equal(await state(bid), "TO_RETURN"); assert.equal(await dep.countDepositsToReturn(db, "coA"), 1)
    const both = await Promise.all([1, 2].map(() => dep.settleDeposit(db, A, bid, { retainedCents: 12000, reason: "Toile déchirée", on: d(16) }, now)))
    assert.deepEqual(both.map((r) => r.ok).sort(), [false, true], "un double clic ne solde qu'une fois")
    assert.equal(await state(bid), "RETAINED"); assert.equal(await dep.countDepositsToReturn(db, "coA"), 0)
    assert.equal(await db.historyLog.count({ where: { entityId: bid, detail: { startsWith: "Caution de T-1" } } }), 2)
    assert.equal(await db.invoice.count(), 0)
  })
  it("autre société : rien à voir, rien à modifier", async () => {
    const id = await book(20, 21, 30000)
    assert.equal((await dep.receiveDeposit(db, B, id, { method: "CHECK", on: d(16) }, now)).ok, false)
    assert.equal((await dep.listDeposits(db, "coB")).open.length, 0); assert.equal(await state(id), "TO_RECEIVE")
  })
  it("réservation annulée avec caution reçue : à rendre ; réception par erreur corrigeable ; montant ajouté après coup", async () => {
    const id = await book(24, 25, null)
    assert.ok((await dep.bookingsWithoutDeposit(db, "coA")).some((b) => b.id === id))
    assert.equal((await dep.setDepositAmount(db, A, id, 10000)).ok, true)
    assert.equal((await dep.receiveDeposit(db, A, id, { method: "CASH", on: d(16) }, now)).ok, true)
    assert.equal((await dep.cancelDepositReceipt(db, A, id)).ok, true); assert.equal(await state(id), "TO_RECEIVE")
    assert.equal((await dep.receiveDeposit(db, A, id, { method: "CARD", on: d(16) }, now)).ok, true)
    assert.equal((await svc.cancelBooking(db, A, id)).ok, true); assert.equal(await state(id), "TO_RETURN")
    assert.equal((await dep.settleDeposit(db, A, id, { retainedCents: 0, reason: "", on: d(16) }, now)).ok, true); assert.equal(await state(id), "RETURNED")
  })
  it("la base refuse une caution incohérente", async () => {
    const id = await book(28, 29, 10000)
    for (const data of [{ depositMethod: "CHECK" }, { depositReceivedOn: d(16), depositMethod: "AUTRE" }, { depositReceivedOn: d(16), depositMethod: "CHECK", depositSettledOn: d(16), depositRetainedCents: 20000, depositRetainedReason: "x" }, { depositReceivedOn: d(16), depositMethod: "CHECK", depositSettledOn: d(16), depositRetainedCents: 10 }])
      await assert.rejects(db.equipmentBooking.update({ where: { id }, data }), JSON.stringify(data))
  })
})
