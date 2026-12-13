/**
 * Signature du contrat avec code (13/12/2026), drapeau CONTRACT_SIGNATURE_OTP_ENABLED (éteint = lot 10 inchangé).
 * Salarié : code à 6 chiffres reçu par e-mail + nom retapé. Employeur : contreseing par un administrateur de la société.
 * Remise : e-mail au salarié avec le lien du PDF signé, date enregistrée. Toute lecture et écriture est bornée par la
 * société de la session. Le code n'est jamais stocké, renvoyé à l'écran ni journalisé : seule son empreinte est gardée.
 */
import { Prisma, type PrismaClient } from "@prisma/client"
import { localParts, safeTimeZone } from "@/lib/hr-hours/hr-hours.core"
import { STAFF_ERRORS, contractTerms, isExpired, nameMatches } from "@/lib/hr-hours/staff.core"
import { signMine, type StaffCtx, type StaffResult, type StaffSelf } from "@/lib/hr-hours/staff.service"
import type { ContractLike } from "@/lib/hr-hours/hr-hours.core"
import {
  COUNTERSIGN_DETAIL, COUNTERSIGN_ERRORS, DELIVERY_DETAIL, DELIVERY_ERRORS, OTP_ERRORS, OTP_MAIL_DETAIL, OTP_MAX_ATTEMPTS,
  codeMatches, codeUsable, deliveryMailContent, generateCode, generateSalt, hashCode, normalizeCode, otpExpiresAt, otpMailContent, planCountersign, resendAllowed, wrongCodeMessage,
} from "@/lib/hr-hours/contract-signature.core"

type Db = PrismaClient
type Tx = Prisma.TransactionClient
export type ContractMailTransport = (m: { to: string; subject: string; text: string; idempotencyKey: string }) => Promise<void>
export interface ContractSignatureDeps { enabled: boolean; appUrl: string | undefined; pepper: string; send: ContractMailTransport }

class Failure extends Error { constructor(readonly userMessage: string) { super(userMessage); this.name = "ContractSignatureFailure" } }
const fail = (m: string): never => { throw new Failure(m) }
async function inTx<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<StaffResult<T>> {
  try { return { ok: true, value: await db.$transaction(fn) } } catch (e) {
    if (e instanceof Failure) return { ok: false, error: e.userMessage }
    throw e
  }
}
const CONTRACT_SELECT = { id: true, employeeId: true, type: true, startDate: true, endDate: true, weeklyMinutes: true, hourlyRateCents: true, monthlyBaseCents: true } as const

/** Adresse e-mail du compte de la session (celle qui reçoit le code) ; `null` si absente. */
async function myEmail(db: Db | Tx, userId: string): Promise<string | null> {
  const u = await db.user.findUnique({ where: { id: userId }, select: { email: true } })
  const e = u?.email?.trim() ?? ""
  return e.includes("@") ? e : null
}

// ───────────────────────────── salarié : demander un code ─────────────────────────────

/** Envoie un code au salarié de la session pour SA demande en attente. Limites : 1 par minute, 5 par heure. */
export async function requestSignatureCode(db: Db, self: StaffSelf, signatureId: string, now: Date, deps: ContractSignatureDeps): Promise<StaffResult<{ email: string }>> {
  if (!deps.enabled) return { ok: false, error: OTP_ERRORS.noCode }
  const code = generateCode()
  const created = await inTx(db, async (tx) => {
    const locked = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "employee_contract_signatures" WHERE "id" = ${signatureId} AND "companyId" = ${self.companyId} AND "employeeId" = ${self.employeeId} FOR UPDATE`
    if (!locked[0]) fail(STAFF_ERRORS.request)
    const s = await tx.employeeContractSignature.findFirst({ where: { id: signatureId, companyId: self.companyId, employeeId: self.employeeId }, select: { status: true, dueDate: true, employee: { select: { userId: true, active: true, company: { select: { name: true } } } } } })
    const sig = s ?? fail(STAFF_ERRORS.request)
    if (sig.status !== "PENDING" || sig.employee.userId !== self.userId || !sig.employee.active) fail(OTP_ERRORS.notPending)
    const settings = await tx.companySettings.findFirst({ where: { companyId: self.companyId }, select: { timezone: true } })
    if (isExpired(sig, localParts(now, safeTimeZone(settings?.timezone)).day)) fail(STAFF_ERRORS.expired)
    const email = (await myEmail(tx, self.userId)) ?? fail(OTP_ERRORS.noEmail)
    const recent = await tx.contractSignatureOtp.findMany({ where: { signatureId, userId: self.userId, createdAt: { gt: new Date(now.getTime() - 3600_000) } }, select: { createdAt: true } })
    const allowed = resendAllowed(recent.map((r) => r.createdAt), now)
    if (!allowed.ok) fail(allowed.error)
    const salt = generateSalt()
    const row = await tx.contractSignatureOtp.create({
      data: { companyId: self.companyId, signatureId, userId: self.userId, email, salt, codeHash: hashCode(code, salt, signatureId, deps.pepper), expiresAt: otpExpiresAt(now), createdAt: now },
      select: { id: true },
    })
    return { id: row.id, email, company: sig.employee.company.name }
  })
  if (!created.ok) return created
  const { id, email, company } = created.value
  try {
    await deps.send({ to: email, ...otpMailContent(code, company), idempotencyKey: `hr-signature-otp-${id}` })
  } catch {
    // Code jamais reçu : il est retiré, pour ne pas compter dans la limite d'une minute.
    await db.contractSignatureOtp.deleteMany({ where: { id, consumedAt: null } })
    return { ok: false, error: OTP_ERRORS.mailFailed }
  }
  await db.historyLog.create({ data: { companyId: self.companyId, actorId: self.userId, action: "UPDATED", entityType: "EmployeeContractSignature", entityId: signatureId, detail: OTP_MAIL_DETAIL, createdAt: now } })
  return { ok: true, value: { email } }
}

/** Dernier code envoyé (sans son empreinte), pour l'écran « Mon contrat ». */
export async function latestCodeInfo(db: Db, self: StaffSelf, signatureIds: string[]): Promise<Map<string, { email: string; expiresAt: Date }>> {
  if (signatureIds.length === 0) return new Map()
  const rows = await db.contractSignatureOtp.findMany({ where: { companyId: self.companyId, userId: self.userId, signatureId: { in: signatureIds }, consumedAt: null }, orderBy: { createdAt: "desc" }, select: { signatureId: true, email: true, expiresAt: true } })
  const map = new Map<string, { email: string; expiresAt: Date }>()
  for (const r of rows) if (!map.has(r.signatureId)) map.set(r.signatureId, { email: r.email, expiresAt: r.expiresAt })
  return map
}

// ───────────────────────────── salarié : signer ─────────────────────────────

/**
 * Signature du salarié. Drapeau éteint : exactement le lot 10. Allumé : sans adresse e-mail, nom retapé seul (méthode
 * NAME_ONLY, signalée comme plus faible) ; sinon code + nom (EMAIL_OTP). Chaque essai de code compte, avant la
 * comparaison (5 au plus), et l'essai est enregistré même si la signature échoue ensuite.
 */
export async function signWithCode(db: Db, self: StaffSelf, signatureId: string, input: { name: string; accept: boolean; code: string }, now: Date, deps: Pick<ContractSignatureDeps, "enabled" | "pepper">): Promise<StaffResult> {
  if (!deps.enabled) return signMine(db, self, signatureId, { name: input.name, accept: input.accept }, now)
  if (!input.accept) return { ok: false, error: STAFF_ERRORS.accept }
  const email = await myEmail(db, self.userId)
  if (!email) return signMine(db, self, signatureId, { name: input.name, accept: input.accept }, now, { method: "NAME_ONLY" })
  // Le nom est contrôlé avant le code : une faute de frappe dans le nom ne consomme pas d'essai.
  const me = await db.employee.findFirst({ where: { id: self.employeeId, companyId: self.companyId, userId: self.userId, active: true }, select: { firstName: true, lastName: true } })
  if (!me) return { ok: false, error: STAFF_ERRORS.request }
  if (!nameMatches(input.name, me.firstName, me.lastName)) return { ok: false, error: STAFF_ERRORS.name }
  const code = normalizeCode(input.code)
  if (!code) return { ok: false, error: OTP_ERRORS.format }
  const last = await db.contractSignatureOtp.findFirst({ where: { signatureId, companyId: self.companyId, userId: self.userId }, orderBy: { createdAt: "desc" }, select: { id: true, salt: true, codeHash: true, email: true, attempts: true, expiresAt: true, consumedAt: true } })
  const usable = codeUsable(last, now)
  if (!usable.ok || !last) return { ok: false, error: usable.ok ? OTP_ERRORS.noCode : usable.error }
  // Essai compté AVANT la comparaison, de façon atomique : jamais plus de 5 essais, même en parallèle.
  const counted = await db.contractSignatureOtp.updateMany({ where: { id: last.id, consumedAt: null, attempts: { lt: OTP_MAX_ATTEMPTS } }, data: { attempts: { increment: 1 } } })
  if (counted.count !== 1) return { ok: false, error: OTP_ERRORS.tooMany }
  if (!codeMatches(code, last.salt, signatureId, last.codeHash, deps.pepper)) return { ok: false, error: wrongCodeMessage(last.attempts + 1) }
  return signMine(db, self, signatureId, { name: input.name, accept: input.accept }, now, { method: "EMAIL_OTP", email: last.email, challengeId: last.id })
}

// ───────────────────────────── employeur : contresigner ─────────────────────────────

/** Un administrateur de la société signe pour l'employeur : nom retapé (celui de SA fiche) et case cochée. */
export async function countersign(db: Db, ctx: StaffCtx, signatureId: string, input: { name: string; confirm: boolean }, now: Date): Promise<StaffResult> {
  return inTx(db, async (tx) => {
    const locked = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "employee_contract_signatures" WHERE "id" = ${signatureId} AND "companyId" = ${ctx.companyId} FOR UPDATE`
    if (!locked[0]) fail(COUNTERSIGN_ERRORS.request)
    const s = await tx.employeeContractSignature.findFirst({ where: { id: signatureId, companyId: ctx.companyId }, select: { id: true, status: true, kind: true, terms: true, signerUserId: true, employerSignedAt: true, contract: { select: CONTRACT_SELECT } } })
    const sig = s ?? fail(COUNTERSIGN_ERRORS.request)
    // Rôle relu en base : fiche ACTIVE d'administrateur dans CETTE société.
    const actor = await tx.employee.findFirst({ where: { userId: ctx.userId, companyId: ctx.companyId, active: true }, select: { role: true, firstName: true, lastName: true } })
    const plan = planCountersign({
      status: sig.status, kind: sig.kind, employerSignedAt: sig.employerSignedAt, termsCurrent: contractTerms(sig.contract as ContractLike) === sig.terms,
      signerUserId: sig.signerUserId, actorUserId: ctx.userId, actorRole: actor?.role ?? null, confirm: input.confirm,
    })
    if (!plan.ok) fail(plan.error)
    if (!actor || !nameMatches(input.name, actor.firstName, actor.lastName)) fail(COUNTERSIGN_ERRORS.name)
    const n = await tx.employeeContractSignature.updateMany({
      where: { id: sig.id, companyId: ctx.companyId, status: "SIGNED", employerSignedAt: null },
      data: { employerSignerId: ctx.userId, employerSignerName: input.name.replace(/\s+/g, " ").trim().slice(0, 120), employerSignedAt: now },
    })
    if (n.count !== 1) fail(COUNTERSIGN_ERRORS.already)
    await tx.historyLog.create({ data: { companyId: ctx.companyId, actorId: ctx.userId, action: "UPDATED", entityType: "EmployeeContractSignature", entityId: sig.id, detail: COUNTERSIGN_DETAIL, createdAt: now } })
    return undefined
  })
}

// ───────────────────────────── remise au salarié ─────────────────────────────

/**
 * Envoie au salarié le lien du PDF signé par les deux parties et enregistre `deliveredAt` quand le prestataire accepte
 * l'e-mail. Peut être relancé par un administrateur (la date reste celle de la première remise).
 */
export async function deliverSignedContract(db: Db, ctx: StaffCtx, signatureId: string, now: Date, deps: ContractSignatureDeps): Promise<StaffResult<{ deliveredAt: Date }>> {
  if (!deps.enabled) return { ok: false, error: DELIVERY_ERRORS.disabled }
  const s = await db.employeeContractSignature.findFirst({
    where: { id: signatureId, companyId: ctx.companyId, status: "SIGNED" },
    select: { id: true, employerSignedAt: true, deliveredAt: true, employee: { select: { user: { select: { email: true } }, company: { select: { name: true } } } } },
  })
  if (!s) return { ok: false, error: COUNTERSIGN_ERRORS.request }
  if (!s.employerSignedAt) return { ok: false, error: DELIVERY_ERRORS.notBoth }
  const to = s.employee.user.email?.trim()
  if (!to || !to.includes("@")) return { ok: false, error: DELIVERY_ERRORS.noEmail }
  let url: string
  try {
    const u = new URL(deps.appUrl ?? "")
    if (u.protocol !== "https:" || u.username || u.password) return { ok: false, error: DELIVERY_ERRORS.disabled }
    url = new URL(`/api/pdf/contrat-signe/${s.id}`, u.origin).toString()
  } catch { return { ok: false, error: DELIVERY_ERRORS.disabled } }
  try {
    await deps.send({ to, ...deliveryMailContent(s.employee.company.name, url), idempotencyKey: `hr-signature-delivery-${s.id}-${now.getTime()}` })
  } catch {
    return { ok: false, error: DELIVERY_ERRORS.failed }
  }
  await db.employeeContractSignature.updateMany({ where: { id: s.id, companyId: ctx.companyId, deliveredAt: null }, data: { deliveredAt: now } })
  await db.historyLog.create({ data: { companyId: ctx.companyId, actorId: ctx.userId, action: "UPDATED", entityType: "EmployeeContractSignature", entityId: s.id, detail: DELIVERY_DETAIL, createdAt: now } })
  return { ok: true, value: { deliveredAt: s.deliveredAt ?? now } }
}
