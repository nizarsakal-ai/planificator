"use server"
// Heures RH, lot 6 : actions de la messagerie interne (drapeaux HR_HOURS_ENABLED et HR_MESSAGING_ENABLED). L'auteur est
// toujours la personne connectée, par SA fiche salarié active dans la société de sa session : aucun identifiant d'auteur
// ni de société n'est lu d'un formulaire. Créer un groupe est réservé aux administrateurs. Le texte d'un message n'est
// jamais écrit dans les journaux.
import { redirect } from "next/navigation"
import { prisma } from "@/lib/prisma"
import { resolveHrHoursAccess, resolveHrSelf, type HrSelfContext } from "@/lib/hr-hours/access"
import { isHrMessagingEnabled } from "@/lib/hr-hours/hr-messaging-feature-flag"
import { CHAT_ERRORS, MAX_ATTACHMENT_BYTES, MAX_BODY } from "@/lib/hr-hours/staff-chat.core"
import * as chat from "@/lib/hr-hours/staff-chat.service"
import { serverNow } from "@/lib/billing/clock"

const ID = /^[A-Za-z0-9_-]{1,64}$/
const UNAVAILABLE = "Opération impossible pour le moment."
const text = (f: FormData, k: string) => { const v = f.get(k); return typeof v === "string" ? v : "" }
const id = (f: FormData, k: string) => { const v = text(f, k).trim(); return ID.test(v) ? v : "" }
const back = (message: string): never => redirect(`/messagerie?${new URLSearchParams({ erreur: message }).toString()}`)

/** La personne connectée et sa fiche ; redirige vers la connexion si besoin ; `null` sans fiche active ou lot éteint. */
async function me(): Promise<HrSelfContext | null> {
  if (!isHrMessagingEnabled()) return null
  const self = await resolveHrSelf()
  if (self === "UNAUTHENTICATED") redirect("/login")
  return self
}

/** Ouvre (ou crée) la conversation à deux avec un collègue, puis l'affiche. */
export async function openDirectAction(form: FormData): Promise<void> {
  const self = await me()
  if (!self) return back(CHAT_ERRORS.profile)
  let result: chat.ChatResult<string>
  try { result = await chat.openDirect(prisma, self, id(form, "employeeId")) } catch (e) {
    console.error("[messagerie] ouverture en échec", e instanceof Error ? e.name : "erreur")
    return back(UNAVAILABLE)
  }
  if (!result.ok) return back(result.error)
  redirect(`/messagerie/${result.value}`)
}

/** Crée un groupe (administrateurs seulement), puis l'affiche. */
export async function createGroupAction(form: FormData): Promise<void> {
  const self = await me()
  if (!self) return back(CHAT_ERRORS.profile)
  const admin = await resolveHrHoursAccess()
  if (!admin.ok || admin.context.companyId !== self.companyId) return back(CHAT_ERRORS.adminOnly)
  const title = text(form, "title").slice(0, 200)
  const members = form.getAll("memberIds").filter((v): v is string => typeof v === "string" && ID.test(v)).slice(0, 100)
  let result: chat.ChatResult<string>
  try { result = await chat.createGroup(prisma, self, title, members) } catch (e) {
    console.error("[messagerie] création de groupe en échec", e instanceof Error ? e.name : "erreur")
    return back(UNAVAILABLE)
  }
  if (!result.ok) return back(result.error)
  redirect(`/messagerie/${result.value}`)
}

export type SendState = { ok: boolean; error: string; sent: number }
/** Envoie un message dans une conversation où la personne connectée participe. Lot 18 : pièce jointe facultative
 * (champ « file »), dont la taille est contrôlée avant lecture ; son type est reconnu par le service d'après son contenu. */
export async function sendMessageAction(prev: SendState, form: FormData): Promise<SendState> {
  const self = await me()
  if (!self) return { ok: false, error: CHAT_ERRORS.profile, sent: prev.sent }
  const body = text(form, "body")
  if (body.length > MAX_BODY * 2) return { ok: false, error: CHAT_ERRORS.body, sent: prev.sent }
  const upload = form.get("file")
  const hasFile = typeof upload === "object" && upload !== null && "arrayBuffer" in upload && upload.size > 0
  if (hasFile && upload.size > MAX_ATTACHMENT_BYTES) return { ok: false, error: CHAT_ERRORS.attachmentSize, sent: prev.sent }
  try {
    const file = hasFile ? { name: upload.name.slice(0, 300), bytes: new Uint8Array(await upload.arrayBuffer()) } : undefined
    const result = await chat.postMessage(prisma, self, id(form, "conversationId"), body, serverNow(), file)
    return result.ok ? { ok: true, error: "", sent: prev.sent + 1 } : { ok: false, error: result.error, sent: prev.sent }
  } catch (e) {
    console.error("[messagerie] envoi en échec", e instanceof Error ? e.name : "erreur")
    return { ok: false, error: UNAVAILABLE, sent: prev.sent }
  }
}

export type ChangeState = { ok: boolean; error: string; done: number }
/** Lot 16 : l'auteur corrige son message (15 minutes au plus après l'envoi). */
export async function editMessageAction(prev: ChangeState, form: FormData): Promise<ChangeState> {
  const self = await me()
  if (!self) return { ok: false, error: CHAT_ERRORS.profile, done: prev.done }
  const body = text(form, "body")
  if (body.length > MAX_BODY * 2) return { ok: false, error: CHAT_ERRORS.body, done: prev.done }
  try {
    const result = await chat.editMessage(prisma, self, id(form, "conversationId"), id(form, "messageId"), body, serverNow())
    return result.ok ? { ok: true, error: "", done: prev.done + 1 } : { ok: false, error: result.error, done: prev.done }
  } catch (e) {
    console.error("[messagerie] modification en échec", e instanceof Error ? e.name : "erreur")
    return { ok: false, error: UNAVAILABLE, done: prev.done }
  }
}

/** Lot 16 : l'auteur supprime son message (15 minutes au plus après l'envoi). Le texte est effacé. */
export async function deleteMessageAction(prev: ChangeState, form: FormData): Promise<ChangeState> {
  const self = await me()
  if (!self) return { ok: false, error: CHAT_ERRORS.profile, done: prev.done }
  try {
    const result = await chat.deleteMessage(prisma, self, id(form, "conversationId"), id(form, "messageId"), serverNow())
    return result.ok ? { ok: true, error: "", done: prev.done + 1 } : { ok: false, error: result.error, done: prev.done }
  } catch (e) {
    console.error("[messagerie] suppression en échec", e instanceof Error ? e.name : "erreur")
    return { ok: false, error: UNAVAILABLE, done: prev.done }
  }
}
