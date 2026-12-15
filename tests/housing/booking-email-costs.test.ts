import { test } from "node:test"
import assert from "node:assert/strict"
import { amountToCents, parseBookingEmailCosts } from "../../src/lib/booking/booking-email-costs"
import { fillBookingCostsFromEmails } from "../../src/lib/housing/housing-costs-fill"

const nonRefundable = `Détail du tarif
   2 chambres
   € 672,73
     ______
   Montant total
   € 1 448,92

Informations de paiement
   Conditions d'annulation
   Frais d'annulation
     * à partir du 8 septembre 2026 20:34: € 1 486,80
     * Cette réservation est non remboursable.`

const freeUntilEvening = `Montant total
 € 939,88

Informations de paiement
Frais d'annulation
 * jusqu'au 12 novembre 2026 23:59: € 0
 * à partir du 13 novembre 2026 00:00: € 916,75`

const twoRooms = `Montant total | € 362,25 |
Chambre 1
Frais d'annulation
 * jusqu'au 2 août 2026 18:00: € 0
 * à partir du 2 août 2026 18:00: € 59
Chambre 2
Frais d'annulation
 * jusqu’au 31 juillet 2026 23:59: € 0
 * à partir du 1 août 2026 00:00: € 59`

test("amountToCents lit les montants Booking", () => {
  assert.equal(amountToCents("1 448,92"), 144892)
  assert.equal(amountToCents("1 512"), 151200)
  assert.equal(amountToCents("95,8"), 9580)
  assert.equal(amountToCents("0"), 0)
  assert.equal(amountToCents("abc"), null)
})

test("réservation non remboursable : prix lu, pas de date d'annulation gratuite", () => {
  assert.deepEqual(parseBookingEmailCosts(nonRefundable), { totalPriceCents: 144892, freeCancellationUntil: null })
})

test("annulation gratuite jusqu'au soir : ce jour-là est le dernier", () => {
  assert.deepEqual(parseBookingEmailCosts(freeUntilEvening), {
    totalPriceCents: 93988,
    freeCancellationUntil: "2026-11-12",
  })
})

test("plusieurs chambres : la date la plus proche l'emporte", () => {
  assert.deepEqual(parseBookingEmailCosts(twoRooms), { totalPriceCents: 36225, freeCancellationUntil: "2026-07-31" })
})

test("« jusqu'au … 00:00 » : la veille est le dernier jour gratuit", () => {
  const text = "Frais d'annulation\n * jusqu'au 5 octobre 2026 00:00: € 0\n * à partir du 5 octobre 2026 00:00: € 80"
  assert.equal(parseBookingEmailCosts(text).freeCancellationUntil, "2026-10-04")
})

test("frais non nuls dès le départ : pas d'annulation gratuite", () => {
  const text = "Frais d'annulation\n * jusqu'au 22 novembre 2026 23:59: € 1 512\n * à partir du 23 novembre 2026 00:00: € 1 512"
  assert.equal(parseBookingEmailCosts(text).freeCancellationUntil, null)
})

test("texte vide ou sans tarif : rien n'est inventé", () => {
  assert.deepEqual(parseBookingEmailCosts(null), { totalPriceCents: null, freeCancellationUntil: null })
  assert.deepEqual(parseBookingEmailCosts("Passer à un compte Business gratuit"), {
    totalPriceCents: null,
    freeCancellationUntil: null,
  })
})

test("fillBookingCostsFromEmails ne remplit que les séjours vides de la société", async () => {
  const updates: Array<{ where: Record<string, unknown>; data: unknown }> = []
  let findWhere: Record<string, unknown> = {}
  const db = {
    pendingAccommodation: {
      async findMany(args: { where: Record<string, unknown> }) {
        findWhere = args.where
        return [
          { accommodationId: "acc-1", rawEmailSnippet: freeUntilEvening },
          { accommodationId: "acc-2", rawEmailSnippet: "aucun tarif ici" },
          { accommodationId: "acc-3", rawEmailSnippet: nonRefundable },
        ]
      },
    },
    accommodation: {
      async updateMany(args: { where: Record<string, unknown>; data: unknown }) {
        updates.push(args)
        return { count: args.where.id === "acc-3" ? 0 : 1 }
      },
    },
  }
  const filled = await fillBookingCostsFromEmails(db as never, "co-1")
  assert.equal(findWhere.companyId, "co-1")
  assert.equal(findWhere.status, "CONFIRMED")
  assert.equal(updates.length, 2)
  assert.deepEqual(updates[0].where, { id: "acc-1", companyId: "co-1", totalPriceCents: null, freeCancellationUntil: null })
  assert.deepEqual(updates[0].data, { totalPriceCents: 93988, freeCancellationUntil: new Date("2026-11-12T00:00:00Z") })
  assert.deepEqual(updates[1].data, { totalPriceCents: 144892, freeCancellationUntil: null })
  assert.equal(filled, 1)
})
