/**
 * Heures RH, lot 30 : envoi de l'e-mail « document à signer », APRÈS la transaction de la demande ou de la relance.
 * Jamais bloquant : un échec laisse la notification dans l'application et n'annule rien. Rien n'est journalisé du
 * destinataire, du contenu ou de l'erreur du prestataire ; un envoi réussi est tracé (HistoryLog) sans donnée personnelle.
 */
import type { PrismaClient } from "@prisma/client"
import {
  SIGNATURE_MAIL_DETAIL, myContractUrl, signatureMailContent, signatureMailKey,
  type SignatureMailKind, type SignatureMailOutcome,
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
