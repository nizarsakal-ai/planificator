// Lecture du prix total et de la date limite d'annulation gratuite dans une confirmation Booking (texte brut, français).
// Logique pure et déterministe : pas d'IA, rien n'est inventé. Un champ illisible reste null.

const MONTHS: Record<string, string> = {
  janvier: "01", fevrier: "02", "février": "02", mars: "03", avril: "04", mai: "05", juin: "06",
  juillet: "07", aout: "08", "août": "08", septembre: "09", octobre: "10", novembre: "11",
  decembre: "12", "décembre": "12",
}

export type BookingEmailCosts = {
  totalPriceCents: number | null
  /** Dernier jour d'annulation gratuite, inclus, « AAAA-MM-JJ ». */
  freeCancellationUntil: string | null
}

/** « 1 448,92 » → 144892 ; « 1 512 » → 151200. */
export function amountToCents(raw: string): number | null {
  const s = raw.replace(/[\s  ]/g, "")
  const m = s.match(/^(\d{1,7})(?:[.,](\d{1,2}))?$/)
  if (!m) return null
  return Number(m[1]) * 100 + (m[2] ? Number(m[2].padEnd(2, "0")) : 0)
}

const AMOUNT = "(?:€|EUR)\\s*(\\d{1,3}(?:[\\s\\u00a0\\u202f]\\d{3})*(?:,\\d{1,2})?)"

function readTotal(text: string): number | null {
  const m = text.match(new RegExp(`Montant total[\\s|*:]*${AMOUNT}`, "i"))
  return m ? amountToCents(m[1]) : null
}

function isoDay(day: string, monthName: string, year: string): string | null {
  const month = MONTHS[monthName.toLowerCase()]
  if (!month) return null
  return `${year}-${month}-${day.padStart(2, "0")}`
}

function previousDay(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - 1)
  return d.toISOString().slice(0, 10)
}

/**
 * Dans la rubrique « Frais d'annulation », chaque ligne « jusqu'au JJ mois AAAA HH:MM: € 0 » marque une période gratuite.
 * Avec plusieurs chambres, on garde la date la plus proche (la plus prudente). Sans ligne à 0 €, la réservation
 * n'est pas annulable gratuitement : null.
 */
function readFreeCancellation(text: string): string | null {
  const re = new RegExp(
    `jusqu['’]au\\s+(\\d{1,2})\\s+([a-zéû]+)\\s+(\\d{4})(?:\\s+(\\d{1,2}):(\\d{2}))?\\s*:?\\s*${AMOUNT}`,
    "gi",
  )
  let best: string | null = null
  for (const m of text.matchAll(re)) {
    if (amountToCents(m[6]) !== 0) continue
    let day = isoDay(m[1], m[2], m[3])
    if (!day) continue
    // « jusqu'au 13 novembre 00:00 » : le 13 n'est déjà plus gratuit.
    if (m[4] !== undefined && Number(m[4]) === 0 && Number(m[5]) === 0) day = previousDay(day)
    if (!best || day < best) best = day
  }
  return best
}

export function parseBookingEmailCosts(text: string | null | undefined): BookingEmailCosts {
  if (!text) return { totalPriceCents: null, freeCancellationUntil: null }
  return { totalPriceCents: readTotal(text), freeCancellationUntil: readFreeCancellation(text) }
}
