/** Date du jour à Paris (AAAA-MM-JJ) : une pièce qui expire « aujourd'hui » l'est à l'heure française. */
export function todayInParis(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit" }).format(now)
}
