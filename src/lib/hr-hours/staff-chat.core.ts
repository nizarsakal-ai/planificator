/**
 * Heures RH, lot 6 : logique PURE de la messagerie interne (aucune base, aucune horloge implicite).
 * Une conversation réunit des fiches salarié d'une même société : à deux (une seule par paire) ou en groupe (titre).
 * Un message est un texte de 1 à 2000 caractères. Lot 16 : son auteur peut le modifier ou le supprimer pendant les
 * 15 minutes qui suivent l'envoi ; un message supprimé garde sa place dans le fil, sans son texte.
 */
import type { Plan } from "@/lib/hr-hours/hr-hours.core"

export const MAX_BODY = 2000
export const MAX_TITLE = 80
/** Participants d'un groupe, auteur compris. */
export const MAX_GROUP_SIZE = 50
/** Messages rendus à l'ouverture d'une conversation, et au plus par relève. */
export const THREAD_PAGE = 100
export const MAX_CONVERSATIONS = 100
/** Au-delà, l'envoi est refusé : garde-fou contre un envoi en boucle. */
export const MAX_MESSAGES_PER_MINUTE = 20
/** Lot 16 : durée pendant laquelle l'auteur peut modifier ou supprimer son message. */
export const CHANGE_WINDOW_MS = 15 * 60_000
/** Lot 16 : ce qui s'affiche à la place d'un message supprimé (son texte n'est plus en base). */
export const DELETED_LABEL = "Message supprimé"

export const CHAT_ERRORS = {
  profile: "Votre compte n'a pas de fiche salarié active dans cette entreprise.",
  body: "Écrivez un message (2000 caractères au plus).",
  title: "Nom du groupe obligatoire (80 caractères au plus).",
  recipient: "Destinataire introuvable dans cette entreprise.",
  self: "Choisissez une autre personne que vous-même.",
  members: "Choisissez au moins une personne (49 au plus).",
  conversation: "Conversation introuvable.",
  tooFast: "Trop de messages en une minute. Patientez un instant.",
  adminOnly: "Seul un administrateur peut créer un groupe.",
  message: "Message introuvable.",
  notYours: "Vous ne pouvez modifier ou supprimer que vos propres messages.",
  tooLate: "Ce message a plus de 15 minutes : il ne peut plus être modifié ni supprimé.",
  alreadyDeleted: "Ce message est déjà supprimé.",
} as const

const fail = (error: string): { ok: false; error: string } => ({ ok: false, error })

/** Texte d'un message : fins de ligne unifiées, espaces de bord retirés, pas plus de deux lignes vides d'affilée. */
export function planBody(raw: string): Plan<string> {
  const body = raw.replace(/\r\n?/g, "\n").replace(/\n{4,}/g, "\n\n\n").trim()
  return body.length < 1 || body.length > MAX_BODY ? fail(CHAT_ERRORS.body) : { ok: true, value: body }
}
export function planTitle(raw: string): Plan<string> {
  const title = raw.replace(/\s+/g, " ").trim()
  return title.length < 1 || title.length > MAX_TITLE ? fail(CHAT_ERRORS.title) : { ok: true, value: title }
}
/** Clé d'une conversation à deux : les deux fiches triées. La même paire donne toujours la même clé. */
export function directKeyOf(a: string, b: string): string | null {
  if (!a || !b || a === b) return null
  return a < b ? `${a}:${b}` : `${b}:${a}`
}
/** Membres d'un groupe hors auteur : sans doublon, sans l'auteur, de 1 à 49. */
export function planGroupMembers(selfId: string, ids: readonly string[]): Plan<string[]> {
  const members = [...new Set(ids)].filter((id) => id !== selfId)
  return members.length < 1 || members.length > MAX_GROUP_SIZE - 1 ? fail(CHAT_ERRORS.members) : { ok: true, value: members }
}

export interface MessageLike { authorId: string; createdAt: Date }
/** Messages des AUTRES arrivés après la dernière lecture (jamais lu : tous). */
export function unreadCount(messages: readonly MessageLike[], selfId: string, lastReadAt: Date | null): number {
  return messages.filter((m) => m.authorId !== selfId && (!lastReadAt || m.createdAt.getTime() > lastReadAt.getTime())).length
}
/**
 * Faut-il prévenir ce destinataire ? Seulement pour le PREMIER message non lu : s'il a déjà un message d'un autre en
 * attente (plus récent que sa dernière lecture), il a déjà été prévenu et n'est pas dérangé de nouveau.
 * `latestForeignAt` : instant du dernier message qu'il n'a pas écrit, avant celui qui part.
 */
export function shouldNotify(lastReadAt: Date | null, latestForeignAt: Date | null): boolean {
  if (!latestForeignAt) return true
  return !!lastReadAt && latestForeignAt.getTime() <= lastReadAt.getTime()
}
/** Nom affiché d'une conversation : le titre du groupe, sinon les autres participants. */
export function conversationLabel(title: string | null, others: readonly string[]): string {
  if (title) return title
  if (others.length === 0) return "Conversation"
  return others.length <= 3 ? others.join(", ") : `${others.slice(0, 3).join(", ")} et ${others.length - 3} autre${others.length - 3 > 1 ? "s" : ""}`
}
/** Aperçu sur une ligne pour la liste des conversations. */
export function preview(body: string, max = 80): string {
  const line = body.replace(/\s+/g, " ").trim()
  return line.length <= max ? line : `${line.slice(0, max - 1)}…`
}

// ───────────────────────────── lot 16 : modifier ou supprimer son message ─────────────────────────────

export interface ChangeableMessage { authorId: string; createdAt: Date; deletedAt: Date | null }
/** Dernier instant où l'auteur peut encore modifier ou supprimer le message. */
export function changeDeadline(createdAt: Date): Date {
  return new Date(createdAt.getTime() + CHANGE_WINDOW_MS)
}
/** L'auteur, et lui seul, peut modifier ou supprimer son message non supprimé, jusqu'à 15 minutes après l'envoi (borne comprise). */
export function planChange(message: ChangeableMessage | null, selfId: string, now: Date): Plan<true> {
  if (!message) return fail(CHAT_ERRORS.message)
  if (message.authorId !== selfId) return fail(CHAT_ERRORS.notYours)
  if (message.deletedAt) return fail(CHAT_ERRORS.alreadyDeleted)
  return now.getTime() > changeDeadline(message.createdAt).getTime() ? fail(CHAT_ERRORS.tooLate) : { ok: true, value: true }
}
