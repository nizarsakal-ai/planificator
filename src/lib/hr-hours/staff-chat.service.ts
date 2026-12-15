/**
 * Heures RH, lot 6 : service de la messagerie interne. Une personne est identifiée par SA fiche salarié active dans la
 * société de sa session (`self`) : rien n'est lu d'un formulaire pour dire qui écrit. Toute lecture et écriture vérifie
 * que `self` participe à la conversation, dans sa société. Le contenu des messages n'est jamais recopié ailleurs : ni
 * dans le journal d'activité, ni dans la notification (« X vous a écrit »), ni dans les journaux techniques.
 * Pas de temps réel au sens strict : la page relit les nouveaux messages toutes les quelques secondes.
 */
import { Prisma, type PrismaClient } from "@prisma/client"
import {
  CHANGE_WINDOW_MS, CHAT_ERRORS, DELETED_LABEL, MAX_CONVERSATIONS, MAX_MESSAGES_PER_MINUTE, THREAD_PAGE, changeDeadline, conversationLabel, directKeyOf, planBody, planChange, planGroupMembers,
  planTitle, preview, shouldNotify, ATTACHMENT_LABEL, COMPANY_ATTACHMENT_QUOTA, planAttachment, planOptionalBody, type AttachmentType,
} from "@/lib/hr-hours/staff-chat.core"

type Db = PrismaClient
type Tx = Prisma.TransactionClient
export interface ChatSelf { companyId: string; userId: string; employeeId: string }
export type ChatResult<T = undefined> = { ok: true; value: T } | { ok: false; error: string }

const isUnique = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002"
const fullName = (e: { firstName: string; lastName: string }) => `${e.firstName} ${e.lastName}`.trim()
/** Peut recevoir un message : fiche active, compte actif. */
const REACHABLE = { active: true, user: { active: true } } as const

export interface ChatContact { id: string; name: string; jobTitle: string | null }
/** Les collègues à qui `self` peut écrire : fiches actives de la société, sauf la sienne. */
export async function chatDirectory(db: Db, self: ChatSelf): Promise<ChatContact[]> {
  const rows = await db.employee.findMany({ where: { companyId: self.companyId, ...REACHABLE, id: { not: self.employeeId } }, orderBy: [{ lastName: "asc" }, { firstName: "asc" }], take: 500, select: { id: true, firstName: true, lastName: true, jobTitle: true } })
  return rows.map((e) => ({ id: e.id, name: fullName(e), jobTitle: e.jobTitle }))
}

/** Ouvre la conversation à deux avec un collègue : celle qui existe déjà, sinon une nouvelle. */
export async function openDirect(db: Db, self: ChatSelf, otherEmployeeId: string): Promise<ChatResult<string>> {
  const directKey = directKeyOf(self.employeeId, otherEmployeeId)
  if (!directKey) return { ok: false, error: CHAT_ERRORS.self }
  const other = await db.employee.findFirst({ where: { id: otherEmployeeId, companyId: self.companyId, ...REACHABLE }, select: { id: true } })
  if (!other) return { ok: false, error: CHAT_ERRORS.recipient }
  const where = { companyId_directKey: { companyId: self.companyId, directKey } }
  const existing = await db.staffConversation.findUnique({ where, select: { id: true } })
  if (existing) return { ok: true, value: existing.id }
  try {
    const created = await db.staffConversation.create({
      data: { companyId: self.companyId, directKey, createdById: self.userId, participants: { create: [{ employeeId: self.employeeId }, { employeeId: other.id }] } },
      select: { id: true },
    })
    return { ok: true, value: created.id }
  } catch (e) {
    if (!isUnique(e)) throw e
    const raced = await db.staffConversation.findUnique({ where, select: { id: true } })
    return raced ? { ok: true, value: raced.id } : { ok: false, error: CHAT_ERRORS.conversation }
  }
}

/** Crée un groupe (réservé aux administrateurs : l'appelant le vérifie). L'auteur en fait partie. */
export async function createGroup(db: Db, self: ChatSelf, rawTitle: string, memberIds: readonly string[]): Promise<ChatResult<string>> {
  const title = planTitle(rawTitle)
  if (!title.ok) return title
  const members = planGroupMembers(self.employeeId, memberIds)
  if (!members.ok) return members
  return db.$transaction(async (tx) => {
    const found = await tx.employee.findMany({ where: { id: { in: members.value }, companyId: self.companyId, ...REACHABLE }, select: { id: true } })
    if (found.length !== members.value.length) return { ok: false as const, error: CHAT_ERRORS.recipient }
    const created = await tx.staffConversation.create({
      data: { companyId: self.companyId, title: title.value, createdById: self.userId, participants: { create: [self.employeeId, ...members.value].map((employeeId) => ({ employeeId })) } },
      select: { id: true },
    })
    await tx.historyLog.create({ data: { companyId: self.companyId, actorId: self.userId, action: "CREATED", entityType: "StaffConversation", entityId: created.id, detail: `Groupe de discussion créé (${members.value.length + 1} participants)` } })
    return { ok: true as const, value: created.id }
  })
}

export interface ConversationRow { id: string; label: string; group: boolean; lastAt: Date; lastPreview: string | null; lastMine: boolean; unread: number }
/** Les conversations de `self`, la plus récente d'abord, avec l'aperçu du dernier message et le nombre de non-lus. */
export async function listConversations(db: Db, self: ChatSelf): Promise<ConversationRow[]> {
  const mine = await db.staffParticipant.findMany({
    where: { companyId: self.companyId, employeeId: self.employeeId },
    orderBy: { conversation: { lastMessageAt: "desc" } }, take: MAX_CONVERSATIONS,
    select: {
      lastReadAt: true,
      conversation: {
        select: {
          id: true, title: true, lastMessageAt: true,
          participants: { where: { employeeId: { not: self.employeeId } }, take: 60, select: { employee: { select: { firstName: true, lastName: true } } } },
          messages: { orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 1, select: { body: true, authorId: true, deletedAt: true, attachmentName: true } },
        },
      },
    },
  })
  const unread = await Promise.all(mine.map((p) => db.staffMessage.count({ where: { conversationId: p.conversation.id, companyId: self.companyId, authorId: { not: self.employeeId }, ...(p.lastReadAt ? { createdAt: { gt: p.lastReadAt } } : {}) } })))
  return mine.map((p, i) => {
    const c = p.conversation, last = c.messages[0]
    return { id: c.id, label: conversationLabel(c.title, c.participants.map((x) => fullName(x.employee))), group: c.title !== null, lastAt: c.lastMessageAt, lastPreview: last ? (last.deletedAt ? DELETED_LABEL : last.body ? preview(last.body) : last.attachmentName ? ATTACHMENT_LABEL : preview(last.body)) : null, lastMine: last?.authorId === self.employeeId, unread: unread[i] }
  })
}
/** Nombre de conversations où `self` a au moins un message non lu (pour le lien d'accès). */
export async function unreadConversations(db: Db, self: ChatSelf): Promise<number> {
  return (await listConversations(db, self)).filter((c) => c.unread > 0).length
}

async function participation(db: Db | Tx, self: ChatSelf, conversationId: string) {
  return db.staffParticipant.findFirst({ where: { conversationId, companyId: self.companyId, employeeId: self.employeeId }, select: { id: true, lastReadAt: true } })
}

/** `changeableUntil` : pour ses propres messages non supprimés, l'instant jusqu'où `self` peut les modifier ou les supprimer.
 * `attachment` (lot 18) : nom, type et taille de la pièce jointe ; jamais son contenu, lu à part par `readAttachment`. */
export interface ThreadAttachment { name: string; type: AttachmentType; size: number }
export interface ThreadMessage { id: string; author: string; mine: boolean; body: string; at: string; edited: boolean; deleted: boolean; changeableUntil: string | null; attachment: ThreadAttachment | null }
export interface ThreadView { id: string; label: string; group: boolean; members: string[]; messages: ThreadMessage[] }
const toMessage = (self: ChatSelf) => (m: { id: string; body: string; createdAt: Date; editedAt: Date | null; deletedAt: Date | null; authorId: string; author: { firstName: string; lastName: string }; attachmentName: string | null; attachmentType: string | null; attachmentSize: number | null }): ThreadMessage => {
  const mine = m.authorId === self.employeeId, deleted = m.deletedAt !== null
  const attachment = !deleted && m.attachmentName && m.attachmentType && m.attachmentSize ? { name: m.attachmentName, type: m.attachmentType as AttachmentType, size: m.attachmentSize } : null
  return { id: m.id, author: fullName(m.author), mine, body: deleted ? "" : m.body, at: m.createdAt.toISOString(), edited: !deleted && m.editedAt !== null, deleted, changeableUntil: mine && !deleted ? changeDeadline(m.createdAt).toISOString() : null, attachment }
}
const MESSAGE_SELECT = { id: true, body: true, createdAt: true, editedAt: true, deletedAt: true, authorId: true, author: { select: { firstName: true, lastName: true } }, attachmentName: true, attachmentType: true, attachmentSize: true } as const

/** Ouvre une conversation : ses 100 derniers messages, et la marque lue. `null` si `self` n'y participe pas. */
export async function openThread(db: Db, self: ChatSelf, conversationId: string, now: Date): Promise<ThreadView | null> {
  const part = await participation(db, self, conversationId)
  if (!part) return null
  const c = await db.staffConversation.findFirst({
    where: { id: conversationId, companyId: self.companyId },
    select: { id: true, title: true, participants: { where: { employeeId: { not: self.employeeId } }, take: 60, select: { employee: { select: { firstName: true, lastName: true } } } }, messages: { orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: THREAD_PAGE, select: MESSAGE_SELECT } },
  })
  if (!c) return null
  await db.staffParticipant.update({ where: { id: part.id }, data: { lastReadAt: now } })
  const members = c.participants.map((x) => fullName(x.employee))
  return { id: c.id, label: conversationLabel(c.title, members), group: c.title !== null, members, messages: c.messages.reverse().map(toMessage(self)) }
}
/** Relève : les messages arrivés après `after` (100 au plus, du plus ancien au plus récent), et la conversation est marquée lue. */
export async function pollThread(db: Db, self: ChatSelf, conversationId: string, after: Date, now: Date): Promise<ThreadMessage[] | null> {
  const part = await participation(db, self, conversationId)
  if (!part) return null
  const rows = await db.staffMessage.findMany({ where: { conversationId, companyId: self.companyId, createdAt: { gt: after } }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: THREAD_PAGE, select: MESSAGE_SELECT })
  if (rows.some((m) => m.authorId !== self.employeeId) || !part.lastReadAt) await db.staffParticipant.update({ where: { id: part.id }, data: { lastReadAt: now } })
  return rows.map(toMessage(self))
}

/**
 * Envoie un message. Les autres participants encore joignables sont prévenus par une notification interne, seulement
 * pour le premier message qu'ils n'ont pas lu (pas une notification par message).
 */
export async function postMessage(db: Db, self: ChatSelf, conversationId: string, rawBody: string, now: Date, file?: { name: string; bytes: Uint8Array }): Promise<ChatResult<string>> {
  // Lot 18 : pièce jointe facultative, contrôlée par son contenu ; le texte devient alors facultatif.
  const attachment = file ? planAttachment(file.name, file.bytes) : null
  if (attachment && !attachment.ok) return attachment
  const body = planOptionalBody(rawBody, attachment !== null)
  if (!body.ok) return body
  return db.$transaction(async (tx) => {
    const part = await participation(tx, self, conversationId)
    if (!part) return { ok: false as const, error: CHAT_ERRORS.conversation }
    const author = await tx.employee.findFirst({ where: { id: self.employeeId, companyId: self.companyId, active: true }, select: { firstName: true, lastName: true } })
    if (!author) return { ok: false as const, error: CHAT_ERRORS.profile }
    const recent = await tx.staffMessage.count({ where: { companyId: self.companyId, authorId: self.employeeId, createdAt: { gt: new Date(now.getTime() - 60_000) } } })
    if (recent >= MAX_MESSAGES_PER_MINUTE) return { ok: false as const, error: CHAT_ERRORS.tooFast }
    const others = await tx.staffParticipant.findMany({ where: { conversationId, companyId: self.companyId, employeeId: { not: self.employeeId }, employee: REACHABLE }, take: 60, select: { employeeId: true, lastReadAt: true, employee: { select: { userId: true } } } })
    for (const o of others) {
      const latest = await tx.staffMessage.findFirst({ where: { conversationId, companyId: self.companyId, authorId: { not: o.employeeId } }, orderBy: [{ createdAt: "desc" }], select: { createdAt: true } })
      if (!shouldNotify(o.lastReadAt, latest?.createdAt ?? null)) continue
      await tx.notification.create({ data: { userId: o.employee.userId, companyId: self.companyId, type: "STAFF_MESSAGE", title: "Nouveau message", message: `${fullName(author)} vous a écrit dans la messagerie.`, link: `/messagerie/${conversationId}` } })
    }
    if (attachment) {
      const used = await tx.staffMessage.aggregate({ where: { companyId: self.companyId, deletedAt: null, attachmentSize: { not: null } }, _sum: { attachmentSize: true } })
      if ((used._sum.attachmentSize ?? 0) + attachment.value.size > COMPANY_ATTACHMENT_QUOTA) return { ok: false as const, error: CHAT_ERRORS.attachmentQuota }
    }
    const described = attachment ? { attachmentName: attachment.value.name, attachmentType: attachment.value.type, attachmentSize: attachment.value.size } : {}
    const created = await tx.staffMessage.create({ data: { companyId: self.companyId, conversationId, authorId: self.employeeId, body: body.value, createdAt: now, ...described }, select: { id: true } })
    if (attachment && file) await tx.staffMessageFile.create({ data: { messageId: created.id, companyId: self.companyId, bytes: Buffer.from(file.bytes) } })
    await tx.staffConversation.update({ where: { id: conversationId }, data: { lastMessageAt: now } })
    await tx.staffParticipant.update({ where: { id: part.id }, data: { lastReadAt: now } })
    return { ok: true as const, value: created.id }
  })
}

// ───────────────────────────── lot 16 : modifier ou supprimer son message ─────────────────────────────

/**
 * Les messages modifiés ou supprimés après `after` (100 au plus), pour que les autres participants les voient changer
 * sans recharger la page. Un message ne change que dans les 15 minutes qui suivent son envoi : la recherche se limite
 * donc aux messages envoyés depuis `after` moins 15 minutes. `null` si `self` ne participe pas.
 */
export async function changedSince(db: Db, self: ChatSelf, conversationId: string, after: Date): Promise<ThreadMessage[] | null> {
  if (!(await participation(db, self, conversationId))) return null
  const rows = await db.staffMessage.findMany({
    where: { conversationId, companyId: self.companyId, createdAt: { gt: new Date(after.getTime() - CHANGE_WINDOW_MS) }, OR: [{ editedAt: { gt: after } }, { deletedAt: { gt: after } }] },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: THREAD_PAGE, select: MESSAGE_SELECT,
  })
  return rows.map(toMessage(self))
}

async function changeable(tx: Tx, self: ChatSelf, conversationId: string, messageId: string, now: Date): Promise<ChatResult<{ body: string; hasAttachment: boolean }>> {
  if (!(await participation(tx, self, conversationId))) return { ok: false, error: CHAT_ERRORS.conversation }
  const message = await tx.staffMessage.findFirst({ where: { id: messageId, conversationId, companyId: self.companyId }, select: { authorId: true, createdAt: true, deletedAt: true, body: true, attachmentName: true } })
  const plan = planChange(message, self.employeeId, now)
  return plan.ok ? { ok: true, value: { body: message?.body ?? "", hasAttachment: Boolean(message?.attachmentName) } } : plan
}

/** L'auteur corrige son message (15 minutes au plus après l'envoi). Le fil montre « modifié ». Aucune notification. */
export async function editMessage(db: Db, self: ChatSelf, conversationId: string, messageId: string, rawBody: string, now: Date): Promise<ChatResult> {
  return db.$transaction(async (tx) => {
    const current = await changeable(tx, self, conversationId, messageId, now)
    if (!current.ok) return current
    // Lot 18 : le texte d'un message qui porte une pièce jointe peut être vidé.
    const body = planOptionalBody(rawBody, current.value.hasAttachment)
    if (!body.ok) return body
    if (current.value.body === body.value) return { ok: true as const, value: undefined }
    const done = await tx.staffMessage.updateMany({ where: { id: messageId, companyId: self.companyId, authorId: self.employeeId, deletedAt: null }, data: { body: body.value, editedAt: now } })
    return done.count === 1 ? { ok: true as const, value: undefined } : { ok: false as const, error: CHAT_ERRORS.alreadyDeleted }
  })
}

/** L'auteur supprime son message (15 minutes au plus après l'envoi) : le texte est effacé de la base, la place reste dans le fil. */
export async function deleteMessage(db: Db, self: ChatSelf, conversationId: string, messageId: string, now: Date): Promise<ChatResult> {
  return db.$transaction(async (tx) => {
    const current = await changeable(tx, self, conversationId, messageId, now)
    if (!current.ok) return current
    // Lot 18 : la pièce jointe est supprimée avec le texte (contenu effacé de la base).
    await tx.staffMessageFile.deleteMany({ where: { messageId, companyId: self.companyId } })
    const done = await tx.staffMessage.updateMany({ where: { id: messageId, companyId: self.companyId, authorId: self.employeeId, deletedAt: null }, data: { body: "", editedAt: null, deletedAt: now, attachmentName: null, attachmentType: null, attachmentSize: null } })
    return done.count === 1 ? { ok: true as const, value: undefined } : { ok: false as const, error: CHAT_ERRORS.alreadyDeleted }
  })
}

// ───────────────────────────── lot 18 : lecture d'une pièce jointe ─────────────────────────────

/** Contenu de la pièce jointe d'un message, pour un participant de la conversation ; `null` sinon ou si le message a été
 * supprimé. Le nom et le type viennent de la base (type reconnu à l'envoi par le contenu du fichier). */
export async function readAttachment(db: Db, self: ChatSelf, conversationId: string, messageId: string): Promise<{ name: string; type: AttachmentType; bytes: Uint8Array } | null> {
  if (!(await participation(db, self, conversationId))) return null
  const m = await db.staffMessage.findFirst({
    where: { id: messageId, conversationId, companyId: self.companyId, deletedAt: null, attachmentName: { not: null } },
    select: { attachmentName: true, attachmentType: true, file: { select: { bytes: true, companyId: true } } },
  })
  if (!m?.attachmentName || !m.attachmentType || !m.file || m.file.companyId !== self.companyId) return null
  return { name: m.attachmentName, type: m.attachmentType as AttachmentType, bytes: new Uint8Array(m.file.bytes) }
}
