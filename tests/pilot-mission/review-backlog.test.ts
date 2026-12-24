/**
 * Planificator Pilote, lot S7 : historique repris hors de la file de contrôle, compté par société. Jeu FICTIF.
 * Exécution : `node --import tsx --test tests/pilot-mission/review-backlog.test.ts`.
 */
import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { backlogByCompany } from "@/lib/pilot-mission/review-queue.core"

const companies = new Map([["g", "GALYA EVENTS"], ["b", "Société B"], ["c", "Société C"]])

describe("backlogByCompany", () => {
  it("ne garde que les sociétés avec un historique, la plus chargée d'abord", () => {
    const r = backlogByCompany(companies, new Map([["g", 784], ["b", 3]]), new Map([["g", 1614], ["c", 10]]))
    assert.deepEqual(r.map((x) => [x.companyId, x.supplierInvoices, x.bankTransactions]), [["g", 784, 1614], ["c", 0, 10], ["b", 3, 0]])
  })

  it("départage à égalité par le nom", () => {
    const r = backlogByCompany(companies, new Map([["c", 2], ["b", 2]]), new Map())
    assert.deepEqual(r.map((x) => x.companyName), ["Société B", "Société C"])
  })

  it("ignore une société inconnue ou inactive et rend une liste vide sans historique", () => {
    assert.deepEqual(backlogByCompany(companies, new Map([["x", 5]]), new Map()), [])
    assert.deepEqual(backlogByCompany(companies, new Map(), new Map()), [])
  })
})
