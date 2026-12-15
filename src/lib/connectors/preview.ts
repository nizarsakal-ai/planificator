/**
 * Aperçu des données reçues : met en phrases lisibles le contenu d'un élément de la zone de transit.
 *
 * Pur (aucun accès base ni réseau). Le contenu vient d'un service externe : il est lu défensivement, champ par champ,
 * et tout ce qui n'a pas la forme attendue retombe sur un affichage générique « libellé : valeur » — jamais de texte
 * technique entre accolades, jamais d'exception.
 */
import type { ConnectorKey } from "./catalog"

export interface PreviewDetail { label: string; value: string }
export interface PreviewRow { title: string; details: PreviewDetail[] }

const ZONE = "Europe/Paris"
const DAY = new Intl.DateTimeFormat("fr-FR", { timeZone: ZONE, day: "2-digit", month: "2-digit", year: "numeric" })
const TIME = new Intl.DateTimeFormat("fr-FR", { timeZone: ZONE, hour: "2-digit", minute: "2-digit" })
const UTC_DAY = new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", day: "2-digit", month: "2-digit", year: "numeric" })
const DAY_ONLY = /^\d{4}-\d{2}-\d{2}$/

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim() : null)
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null)
const record = (v: unknown): Record<string, unknown> => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const parse = (v: string): Date | null => { const d = new Date(v); return Number.isNaN(d.getTime()) ? null : d }

/** Jour seul (« 2026-12-01 ») : affiché tel quel, sans décalage de fuseau. */
function formatDay(v: unknown): string | null {
  const s = str(v)
  if (s === null) return null
  const d = parse(DAY_ONLY.test(s) ? `${s}T00:00:00Z` : s)
  if (d === null) return null
  return DAY_ONLY.test(s) ? UTC_DAY.format(d) : DAY.format(d)
}

/** Période d'un événement d'agenda, en heure française. Journée entière : la fin fournie par Google est exclue. */
export function formatEventPeriod(startsAt: unknown, endsAt: unknown, allDay: boolean): string | null {
  const s = str(startsAt), e = str(endsAt)
  if (s === null) return null
  if (allDay || DAY_ONLY.test(s)) {
    const first = formatDay(s)
    if (first === null) return null
    const end = e !== null && DAY_ONLY.test(e) ? parse(`${e}T00:00:00Z`) : null
    const last = end === null ? null : UTC_DAY.format(new Date(end.getTime() - 86_400_000))
    return last !== null && last !== first ? `Du ${first} au ${last} (journées entières)` : `${first} (journée entière)`
  }
  const start = parse(s)
  if (start === null) return null
  const end = e === null ? null : parse(e)
  const from = `${DAY.format(start)} de ${TIME.format(start)}`
  if (end === null) return `${DAY.format(start)} à ${TIME.format(start)}`
  return DAY.format(start) === DAY.format(end) ? `${from} à ${TIME.format(end)}` : `Du ${DAY.format(start)} ${TIME.format(start)} au ${DAY.format(end)} ${TIME.format(end)}`
}

const euros = (cents: number, currency: string | null): string => {
  try { return new Intl.NumberFormat("fr-FR", { style: "currency", currency: currency ?? "EUR" }).format(cents / 100) }
  catch { return `${(cents / 100).toFixed(2).replace(".", ",")} ${currency ?? ""}`.trim() }
}

const ORDER_STATUS: Record<string, string> = {
  paid: "Payée", pending: "En attente de paiement", authorized: "Paiement autorisé", partially_paid: "Partiellement payée",
  refunded: "Remboursée", partially_refunded: "Partiellement remboursée", voided: "Annulée",
}
const CONTACT_STATUS: Record<string, string> = {
  subscribed: "Abonné", unsubscribed: "Désabonné", cleaned: "Adresse invalide", pending: "En attente de confirmation", transactional: "Transactionnel", archived: "Archivé",
}

const push = (out: PreviewDetail[], label: string, value: string | null) => { if (value !== null) out.push({ label, value }) }

/** Affichage générique : chaque champ simple devient « libellé : valeur ». */
function generic(p: Record<string, unknown>): PreviewDetail[] {
  const out: PreviewDetail[] = []
  for (const [k, v] of Object.entries(p)) {
    if (typeof v === "string" && v.trim() !== "") out.push({ label: k, value: v.trim() })
    else if (typeof v === "number" && Number.isFinite(v)) out.push({ label: k, value: String(v) })
    else if (typeof v === "boolean") out.push({ label: k, value: v ? "Oui" : "Non" })
  }
  return out
}

export function describeStagedRecord(key: ConnectorKey, resource: string, payload: unknown): PreviewRow {
  const p = record(payload)
  const details: PreviewDetail[] = []

  if (key === "google_calendar" && resource === "events") {
    const cancelled = p.cancelled === true
    push(details, "Quand", formatEventPeriod(p.startsAt, p.endsAt, p.allDay === true))
    push(details, "Lieu", str(p.location))
    if (cancelled) push(details, "État", "Annulé")
    return { title: str(p.title) ?? (cancelled ? "Événement annulé" : "Événement sans titre"), details }
  }
  if (key === "slack" && resource === "channels") {
    const members = num(p.members)
    push(details, "Membres", members === null ? null : String(members))
    const name = str(p.name)
    return { title: name === null ? "Canal sans nom" : `#${name}`, details }
  }
  if (key === "shopify" && resource === "orders") {
    const total = num(p.totalCents), status = str(p.status)
    push(details, "Montant", total === null ? null : euros(total, str(p.currency)))
    push(details, "Paiement", status === null ? null : (ORDER_STATUS[status] ?? status))
    push(details, "Date", formatDay(p.orderedOn))
    const number = str(p.number)
    return { title: number === null ? "Commande" : `Commande ${number}`, details }
  }
  if (key === "shopify" && resource === "customers") {
    const count = num(p.ordersCount)
    push(details, "Courriel", str(p.email))
    push(details, "Commandes", count === null ? null : String(count))
    return { title: str(p.name) ?? str(p.email) ?? "Client sans nom", details: str(p.name) === null ? details.filter((d) => d.label !== "Courriel") : details }
  }
  if (key === "mailchimp" && resource === "contacts") {
    const status = str(p.status)
    push(details, "Abonnement", status === null ? null : (CONTACT_STATUS[status] ?? status))
    push(details, "Consentement", typeof p.consent === "boolean" ? (p.consent ? "Oui" : "Non") : null)
    push(details, "Depuis le", formatDay(p.subscribedOn))
    return { title: str(p.email) ?? "Contact sans adresse", details }
  }
  return { title: "Élément reçu", details: generic(p) }
}
