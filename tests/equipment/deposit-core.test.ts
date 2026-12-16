import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { depositState, planDepositAmount, planDepositReceive, planDepositSettle, type DepositFields } from "@/lib/equipment/deposit.core"

const d = (day: number) => new Date(Date.UTC(2026, 11, day))
const b = (x: Partial<DepositFields> = {}): DepositFields => ({ status: "RESERVED", depositCents: 50000, depositReceivedOn: null, depositSettledOn: null, depositRetainedCents: null, ...x })
const held = (status: DepositFields["status"]) => b({ status, depositReceivedOn: d(10) })
const today = d(16)

describe("cautions : états et règles", () => {
  it("états successifs", () => {
    assert.equal(depositState(b()), "TO_RECEIVE")
    assert.equal(depositState(held("CHECKED_OUT")), "HELD")
    assert.equal(depositState(held("RETURNED")), "TO_RETURN"); assert.equal(depositState(held("CANCELLED")), "TO_RETURN")
    assert.equal(depositState(b({ status: "RETURNED", depositReceivedOn: d(10), depositSettledOn: d(12), depositRetainedCents: 0 })), "RETURNED")
    assert.equal(depositState(b({ status: "RETURNED", depositReceivedOn: d(10), depositSettledOn: d(12), depositRetainedCents: 1 })), "RETAINED")
    assert.equal(depositState(b({ status: "RETURNED" })), null); assert.equal(depositState(b({ depositCents: null })), null); assert.equal(depositState(b({ depositCents: 0 })), null)
  })
  it("montant : modifiable tant que rien n'est reçu", () => {
    assert.equal(planDepositAmount(b(), 100).ok, true); assert.equal(planDepositAmount(b(), null).ok, true)
    for (const [x, c] of [[held("RESERVED"), 100], [b({ status: "CANCELLED" }), 100], [b(), 0], [b(), -1]] as const) assert.equal(planDepositAmount(x, c).ok, false)
  })
  it("réception : mode connu, pas dans le futur, une seule fois", () => {
    assert.equal(planDepositReceive(b(), "CHECK", today, today).ok, true)
    assert.equal(planDepositReceive(b(), "toString", today, today).ok, false)
    assert.equal(planDepositReceive(b(), "CHECK", d(17), today).ok, false)
    assert.equal(planDepositReceive(held("RESERVED"), "CHECK", today, today).ok, false)
  })
  it("restitution : après le retour, retenue motivée et bornée", () => {
    const settle = (x: DepositFields, retainedCents: number, reason = "", on = today) => planDepositSettle(x, { retainedCents, reason, on }, today)
    assert.deepEqual(settle(held("RETURNED"), 0, "ignoré"), { ok: true, value: { retainedCents: 0, reason: null, on: today } })
    assert.deepEqual(settle(held("RETURNED"), 5000, " Bâche déchirée "), { ok: true, value: { retainedCents: 5000, reason: "Bâche déchirée", on: today } })
    assert.equal(settle(held("CHECKED_OUT"), 0).ok, false)
    assert.equal(settle(held("RETURNED"), 5000, " ").ok, false); assert.equal(settle(held("RETURNED"), 50001, "x").ok, false); assert.equal(settle(held("RETURNED"), -1, "x").ok, false)
    assert.equal(settle(held("RETURNED"), 0, "", d(9)).ok, false); assert.equal(settle(held("RETURNED"), 0, "", d(17)).ok, false); assert.equal(settle(b({ status: "RETURNED" }), 0).ok, false)
  })
})
