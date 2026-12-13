/**
 * Fenêtre de date d'un ticket du chauffeur : règle partagée par l'écran (navigateur) et le serveur.
 * Aucune dépendance serveur : importable côté client.
 */

/** Ancienneté maximale d'un ticket déposé par le chauffeur. */
export const DRIVER_TICKET_MAX_AGE_DAYS = 62

const DAY_MS = 86_400_000
const parseDay = (d: string) => Date.parse(`${d}T00:00:00Z`)

/** Premier jour accepté (AAAA-MM-JJ) pour `today` (jour civil de l'entreprise). */
export function earliestTicketDay(today: string): string {
  return new Date(parseDay(today) - DRIVER_TICKET_MAX_AGE_DAYS * DAY_MS).toISOString().slice(0, 10)
}

/** Date du ticket : ni future, ni trop ancienne. */
export function ticketDayAllowed(ticketDay: string, today: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ticketDay) || !Number.isFinite(parseDay(ticketDay))) return false
  return ticketDay <= today && ticketDay >= earliestTicketDay(today)
}

/**
 * Date lue sur la photo → date proposée au chauffeur. Une date hors fenêtre (mal lue, ou autre date
 * imprimée sur le ticket : validité de carte, abonnement…) n'est jamais pré-remplie : elle serait
 * refusée à l'envoi. La date du jour reste proposée et la date ignorée est signalée.
 */
export function ticketDayFromReading(read: string | null | undefined, today: string): { day: string; ignored: string | null } {
  if (!read) return { day: today, ignored: null }
  return ticketDayAllowed(read, today) ? { day: read, ignored: null } : { day: today, ignored: read }
}

/** JJ/MM/AAAA pour l'affichage. */
export const frenchDay = (d: string) => d.split("-").reverse().join("/")
