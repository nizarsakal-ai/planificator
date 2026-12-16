/**
 * Annulation confirmée par Booking : le séjour correspondant est noté annulé, et les administrateurs sont prévenus.
 *
 * Prudence : seul un e-mail de booking.com qui CONFIRME l'annulation compte (pas une demande, pas une simple mention).
 * Le séjour est retrouvé par son numéro de réservation, sinon par la même adresse ET les mêmes dates. Aucun séjour sûr, ou
 * plusieurs possibles : rien n'est modifié, les administrateurs sont prévenus pour vérifier eux-mêmes.
 */
import type { Prisma } from "@prisma/client"
import { classifyBookingEmailIntent } from "@/lib/booking/booking-email-intent"
import { regexFallbackParser } from "@/lib/booking/extract-booking-fields"
import { buildHousingMatchKey, simplifyText } from "@/lib/housing/housing-place-key"
import { housingTaskTitle } from "@/lib/chantiers/worksite-cancellation-impact"

const CONFIRMED = [
  /votre reservation a (?:bien )?ete annulee/,
  /votre reservation a l etablissement .{1,160} a (?:bien )?ete annulee/,
  /^reservation a l etablissement .{1,160} annulee$/,
  /your (?:booking|reservation) (?:has been|was) (?:successfully )?cancell?ed/,
]
/** L'objet doit l'annoncer lui-même : le texte d'un message d'hébergeur peut parler d'annulation sans que rien ne soit annulé. */
const SUBJECT_CANCELLED = /\b(?:annulee|cancell?ed)\b/
const SUBJECT_OTHER = /\b(?:message|demande|request|question)\b/
const REFERENCE = /(?:num[ée]ro de r[ée]servation|r[ée]servation n[°o]|booking number|confirmation number)\s*[:\-]?\s*(\d{9,12})\b/i

export function extractBookingReference(text: string): string | null {
  return text.match(REFERENCE)?.[1] ?? null
}

export interface BookingCancellation { reference: string | null; address: string | null; city: string | null; zipCode: string | null; startDate: string | null; endDate: string | null }

/** null si l'e-mail n'est pas une confirmation d'annulation envoyée par booking.com. */
export function parseBookingCancellation(input: { from: string; subject: string; bodyText: string }): BookingCancellation | null {
  const address = input.from.match(/<([^<>]+)>\s*$/)?.[1] ?? input.from
  if (!/^[^\s@]+@(?:[a-z0-9-]+\.)*booking\.com$/i.test(address.trim())) return null
  if (classifyBookingEmailIntent({ subject: input.subject, bodyText: input.bodyText }).intent !== "ANNULATION") return null
  const subject = simplifyText(input.subject), body = simplifyText(input.bodyText)
  if (!SUBJECT_CANCELLED.test(subject) || SUBJECT_OTHER.test(subject)) return null
  if (!CONFIRMED.some((p) => p.test(subject) || p.test(body))) return null
  const f = regexFallbackParser(input.bodyText)
  return { reference: extractBookingReference(input.bodyText), address: f.address, city: f.city, zipCode: f.zipCode, startDate: f.startDate, endDate: f.endDate }
}

type Tx = Pick<Prisma.TransactionClient, "accommodation" | "pendingAccommodation" | "task" | "user" | "notification">
const fr = (d: Date) => d.toISOString().slice(0, 10).split("-").reverse().join("/")
const day = (s: string) => new Date(`${s}T00:00:00.000Z`)
/** Le numéro figure en entier dans les notes (séjours saisis à la main ou lus par le scan). */
const mentions = (notes: string | null, reference: string) => new RegExp(`(?<!\\d)${reference}(?!\\d)`).test(notes ?? "")

/** Le séjour porte un autre numéro : même adresse et mêmes dates, mais une nouvelle réservation (annulée puis réservée de nouveau). */
const hasOtherReference = (r: { notes: string | null }, reference: string | null) => {
  const known = [...(r.notes ?? "").matchAll(/n[°o]\s*(\d{9,12})(?!\d)/gi)].map((m) => m[1])
  return reference !== null && known.length > 0 && !known.includes(reference)
}

export type CancellationOutcome = { resultType: "CANCELLATION"; resultEntityId: string | null; matched: "STAY" | "PENDING" | "NONE" }

/** À appeler dans la transaction qui marque l'e-mail traité. */
export async function applyBookingCancellation(tx: Tx, companyId: string, c: BookingCancellation): Promise<CancellationOutcome> {
  const key = buildHousingMatchKey(c)
  const samePlace = (s: { address: string | null; city: string | null; zipCode: string | null }) => key !== null && buildHousingMatchKey(s) === key
  const dates = c.startDate && c.endDate ? { startDate: day(c.startDate), endDate: day(c.endDate) } : null
  /** Par numéro d'abord ; sinon même adresse et mêmes dates. Un seul candidat, ou aucun. */
  const pick = <T extends { address: string | null; city: string | null; zipCode: string | null; startDate: Date | null; endDate: Date | null; notes: string | null }>(rows: T[], ref: (r: T) => boolean): T | null => {
    const byRef = c.reference ? rows.filter(ref) : []
    if (byRef.length > 0) return byRef.length === 1 ? byRef[0] : null
    const byPlace = dates ? rows.filter((r) => samePlace(r) && !hasOtherReference(r, c.reference) && r.startDate?.getTime() === dates.startDate.getTime() && r.endDate?.getTime() === dates.endDate.getTime()) : []
    return byPlace.length === 1 ? byPlace[0] : null
  }
  const admins = await tx.user.findMany({ where: { companyId, role: { in: ["ADMIN", "SUPER_ADMIN"] }, active: true }, select: { id: true } })
  const notify = async (title: string, message: string) => {
    if (admins.length > 0) await tx.notification.createMany({ data: admins.map((a) => ({ userId: a.id, companyId, type: "ACCOMMODATION_CANCELLED" as const, title, message, link: "/logements" })) })
  }

  const or = [...(c.reference ? [{ bookingReference: c.reference }, { notes: { contains: c.reference } }] : []), ...(dates ? [dates] : [])]
  const stays = or.length === 0 ? [] : await tx.accommodation.findMany({
    where: { companyId, status: { not: "CANCELLED" }, OR: or },
    select: { id: true, address: true, city: true, zipCode: true, startDate: true, endDate: true, notes: true, bookingReference: true, team: { select: { name: true } } },
  })
  const stay = pick(stays, (s) => s.bookingReference === c.reference || (!!c.reference && mentions(s.notes, c.reference)))
  if (stay) {
    await tx.accommodation.updateMany({ where: { id: stay.id, companyId, status: { not: "CANCELLED" } }, data: { status: "CANCELLED" } })
    // Demande d'annulation née d'un chantier annulé : terminée en même temps.
    await tx.task.updateMany({ where: { companyId, title: housingTaskTitle(stay), status: { not: "DONE" } }, data: { status: "DONE" } })
    await notify(`Logement annulé — ${stay.team.name}`, `Booking confirme l'annulation : ${stay.address}${stay.city ? `, ${stay.city}` : ""}, du ${fr(stay.startDate)} au ${fr(stay.endDate)}. Vérifiez si l'équipe a besoin d'un autre logement.`)
    return { resultType: "CANCELLATION", resultEntityId: stay.id, matched: "STAY" }
  }

  // Réservation encore en attente de validation : elle ne doit plus pouvoir être confirmée.
  const pendings = or.length === 0 ? [] : await tx.pendingAccommodation.findMany({
    where: { companyId, status: "PENDING", OR: [...(c.reference ? [{ externalSourceId: c.reference }, { notes: { contains: c.reference } }, { rawEmailSnippet: { contains: c.reference } }] : []), ...(dates ? [dates] : [])] },
    select: { id: true, address: true, city: true, zipCode: true, startDate: true, endDate: true, notes: true, externalSourceId: true, rawEmailSnippet: true },
  })
  const pending = pick(pendings, (p) => p.externalSourceId === c.reference || (!!c.reference && (mentions(p.notes, c.reference) || mentions(p.rawEmailSnippet, c.reference))))
  if (pending) {
    await tx.pendingAccommodation.updateMany({ where: { id: pending.id, companyId, status: "PENDING" }, data: { status: "DISMISSED" } })
    await notify("Réservation annulée", `Booking confirme l'annulation d'une réservation en attente${pending.address ? ` : ${pending.address}` : ""}. Elle est retirée de la liste.`)
    return { resultType: "CANCELLATION", resultEntityId: pending.id, matched: "PENDING" }
  }

  const place = [c.address, c.city].filter(Boolean).join(", ")
  await notify("Annulation Booking à vérifier", `Booking confirme une annulation${c.reference ? ` (n° ${c.reference})` : ""}${place ? ` : ${place}` : ""}${dates ? `, du ${fr(dates.startDate)} au ${fr(dates.endDate)}` : ""}. Aucun séjour en cours ne correspond avec certitude : rien n'a été modifié.`)
  return { resultType: "CANCELLATION", resultEntityId: null, matched: "NONE" }
}

/** Ajoute le numéro de réservation aux notes d'un séjour lu, pour retrouver son annulation plus tard. */
export function notesWithReference(notes: string | null | undefined, text: string): string | null {
  const reference = extractBookingReference(text)
  const base = notes?.trim() || null
  if (!reference || mentions(base, reference)) return base
  return [base, `Booking n° ${reference}`].filter(Boolean).join(" · ")
}
