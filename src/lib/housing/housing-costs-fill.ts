// Complète le prix et la date limite d'annulation des séjours à partir de la confirmation Booking gardée en base
// (réservation en attente confirmée). Ne touche jamais un séjour déjà renseigné à la main.

import { parseBookingEmailCosts } from "@/lib/booking/booking-email-costs"

type FillDb = {
  pendingAccommodation: {
    findMany(args: {
      where: Record<string, unknown>
      select: { accommodationId: true; rawEmailSnippet: true }
    }): Promise<Array<{ accommodationId: string | null; rawEmailSnippet: string | null }>>
  }
  accommodation: {
    updateMany(args: {
      where: Record<string, unknown>
      data: { totalPriceCents: number | null; freeCancellationUntil: Date | null }
    }): Promise<{ count: number }>
  }
}

export async function fillBookingCostsFromEmails(db: FillDb, companyId: string): Promise<number> {
  const rows = await db.pendingAccommodation.findMany({
    where: {
      companyId,
      status: "CONFIRMED",
      accommodationId: { not: null },
      rawEmailSnippet: { not: null },
    },
    select: { accommodationId: true, rawEmailSnippet: true },
  })

  let filled = 0
  for (const row of rows) {
    if (!row.accommodationId) continue
    const costs = parseBookingEmailCosts(row.rawEmailSnippet)
    if (costs.totalPriceCents == null && costs.freeCancellationUntil == null) continue
    const res = await db.accommodation.updateMany({
      // Seulement un séjour de la même société, encore vide des deux côtés.
      where: { id: row.accommodationId, companyId, totalPriceCents: null, freeCancellationUntil: null },
      data: {
        totalPriceCents: costs.totalPriceCents,
        freeCancellationUntil: costs.freeCancellationUntil ? new Date(`${costs.freeCancellationUntil}T00:00:00Z`) : null,
      },
    })
    filled += res.count
  }
  return filled
}

/** Version qui ne bloque jamais la page. */
export async function fillBookingCostsSafely(db: FillDb, companyId: string): Promise<void> {
  try {
    await fillBookingCostsFromEmails(db, companyId)
  } catch (err) {
    console.error("[logements] coûts Booking", err instanceof Error ? err.name : "Error")
  }
}
