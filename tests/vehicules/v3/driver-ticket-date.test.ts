import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { earliestTicketDay, frenchDay, ticketDayAllowed, ticketDayFromReading } from "@/lib/vehicules/v3/driver-ticket-date"
import { extractVehicleDocumentFields } from "@/lib/vehicules/v3/document-recognition-domain"

const today = "2026-11-18"
const truck = { matricule: "AA-000-AA", marque: null }
const readDay = (text: string) => extractVehicleDocumentFields({ category: "EXPENSE_RECEIPT", text, truck }).expense?.date?.value ?? null

describe("date d'un ticket du chauffeur", () => {
  it("fenêtre : 62 jours en arrière jusqu'à aujourd'hui, jamais le futur", () => {
    assert.equal(earliestTicketDay(today), "2026-09-17")
    assert.equal(ticketDayAllowed("2026-09-17", today), true)
    assert.equal(ticketDayAllowed("2026-09-16", today), false)
    assert.equal(ticketDayAllowed(today, today), true)
    assert.equal(ticketDayAllowed("2026-11-19", today), false)
    assert.equal(ticketDayAllowed("2026-02-30", today), false)
  })

  // Reproduction (tickets de péage fictifs) : une date lue hors fenêtre était pré-remplie, puis refusée à
  // l'envoi (TICKET_DATE_INVALID), à chaque nouvel essai avec la même photo (cas du 18/11 : 3 refus).
  for (const [name, text, expected] of [
    ["année mal lue (26 → 20)", "AUTOROUTE EXEMPLE\nGARE DE TEST\nLe 18/11/20 15:12\nMONTANT TTC 12,40 EUR", "2020-11-18"],
    ["autre date imprimée avant (validité)", "AUTOROUTE EXEMPLE\nCARTE VALABLE DU 01/09/2025\nGARE DE TEST 18/11/26 15:12\nTOTAL 12,40 EUR", "2025-09-01"],
    ["date ancienne sans libellé", "PEAGE\nN 0012 15/03/24\n18/11/26 15:12\nTOTAL 12,40", "2024-03-15"],
  ] as const) {
    it(`date lue hors fenêtre (${name}) : ignorée, signalée, date du jour proposée`, () => {
      const read = readDay(text)
      assert.equal(read, expected)
      assert.equal(ticketDayAllowed(read!, today), false, "le serveur la refuserait")
      const proposed = ticketDayFromReading(read, today)
      assert.deepEqual(proposed, { day: today, ignored: expected })
      assert.equal(ticketDayAllowed(proposed.day, today), true)
    })
  }

  it("date lue valide : reprise telle quelle", () => {
    const read = readDay("AUTOROUTE EXEMPLE\nGARE DE TEST\nLe 17/11/26 15:12\nMONTANT TTC 12,40 EUR")
    assert.deepEqual(ticketDayFromReading(read, today), { day: "2026-11-17", ignored: null })
    assert.deepEqual(ticketDayFromReading(null, today), { day: today, ignored: null })
    assert.equal(frenchDay("2020-11-18"), "18/11/2020")
  })
})
