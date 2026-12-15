/**
 * Heures RH, lot 30 : envoi de l'e-mail « document à signer », APRÈS la transaction de la demande ou de la relance.
 * Jamais bloquant : un échec laisse la notification dans l'application et n'annule rien. Rien n'est journalisé du
 * destinataire, du contenu ou de l'erreur du prestataire ; un envoi réussi est tracé (HistoryLog) sans donnée personnelle.
 */
import type { PrismaClient } from "@prisma/client"
import {
  ANSWER_MAIL_DETAIL, SIGNATURE_MAIL_DETAIL, answerMailContent, answerMailKey, appLink, myContractUrl, signatureMailContent, signatureMailKey,
  type AnswerMailKind, type SignatureMailKind, type SignatureMailOutcome,
} from "@/lib/hr-hours/signature-mail.core"

export type SignatureMailTransport = (m: { to: string; subject: string; text: string; idempotencyKey: string }) => Promise<void>
export interface SignatureMailDeps { enabled: boolean; appUrl: string | undefined; send: SignatureMailTransport }

export async function sendSignatureMail(
  db: PrismaClient, ctx: { companyId: string; userId: string }, signatureId: string, kind: SignatureMailKind, now: Date, deps: SignatureMailDeps,
): Promise<SignatureMailOutcome> {
  if (!deps.enabled) return "DISABLED"
  const url = myContractUrl(deps.appUrl)
  if (!url) return "FAILED"
  // Demande encore en attente, salarié actif de la même société, jamais le responsable lui-même.
  const s = await db.employeeContractSignature.findFirst({
    where: { id: signatureId, companyId: ctx.companyId, status: "PENDING", employee: { active: true, companyId: ctx.companyId } },
    select: { employee: { select: { userId: true, user: { select: { email: true } }, company: { select: { name: true } } } } },
  })
  const to = s?.employee.user.email?.trim()
  if (!s || !to || s.employee.userId === ctx.userId) return "SKIPPED"
  const { subject, text } = signatureMailContent(kind, s.employee.company.name, url)
  try {
    await deps.send({ to, subject, text, idempotencyKey: signatureMailKey(kind, signatureId, now) })
  } catch {
    return "FAILED"
  }
  await db.historyLog.create({ data: { companyId: ctx.companyId, actorId: ctx.userId, action: "UPDATED", entityType: "EmployeeContractSignature", entityId: signatureId, detail: SIGNATURE_MAIL_DETAIL[kind], createdAt: now } })
  return "SENT"
}

/**
 * Lot 31 : e-mail au responsable qui a envoyé le document, après la réponse du salarié (signature ou refus). Seulement
 * si la réponse est bien celle du salarié de la session, et si le responsable est encore administrateur actif de la
 * société et n'est pas le salarié lui-même.
 */
export async function sendAnswerMail(
  db: PrismaClient, self: { companyId: string; userId: string; employeeId: string }, signatureId: string, kind: AnswerMailKind, now: Date, deps: SignatureMailDeps,
): Promise<SignatureMailOutcome> {
  if (!deps.enabled) return "DISABLED"
  const url = appLink(deps.appUrl, "/planning-horaire/signatures")
  if (!url) return "FAILED"
  const s = await db.employeeContractSignature.findFirst({
    where: { id: signatureId, companyId: self.companyId, employeeId: self.employeeId, status: kind },
    select: { requestedById: true, employee: { select: { company: { select: { name: true } } } } },
  })
  if (!s || s.requestedById === self.userId) return "SKIPPED"
  const boss = await db.employee.findFirst({
    where: { userId: s.requestedById, companyId: self.companyId, active: true, role: { in: ["ADMIN", "SUPER_ADMIN"] } },
    select: { user: { select: { email: true } } },
  })
  const to = boss?.user.email?.trim()
  if (!to) return "SKIPPED"
  const { subject, text } = answerMailContent(kind, s.employee.company.name, url)
  try {
    await deps.send({ to, subject, text, idempotencyKey: answerMailKey(signatureId) })
  } catch {
    return "FAILED"
  }
  await db.historyLog.create({ data: { companyId: self.companyId, actorId: self.userId, action: "UPDATED", entityType: "EmployeeContractSignature", entityId: signatureId, detail: ANSWER_MAIL_DETAIL[kind], createdAt: now } })
  return "SENT"
}
