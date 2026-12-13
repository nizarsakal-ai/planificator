/**
 * Heures RH, lot 10 : service — demandes de signature d'un contrat ou d'un avenant, réponse du salarié, services de
 * l'entreprise. Toute lecture et écriture est bornée par la société de la session ; côté salarié, par SA fiche.
 * Chaque écriture est auditée (HistoryLog) dans sa transaction ; ni le journal ni les notifications ne portent de nom,
 * de salaire ou de texte de contrat.
 */
import { createHash } from "node:crypto"
import { Prisma, type PrismaClient } from "@prisma/client"
import { localParts, parseDay, safeTimeZone, type ContractLike } from "@/lib/hr-hours/hr-hours.core"
import {
  MAX_DEPARTMENTS, REMINDER_DETAIL, STAFF_ERRORS, contractTerms, isExpired, planDueDate, reminderAllowed, signatureState, isContractKind, nameMatches, planDecline, planDepartmentName, planSignatureRequest, sameDepartmentName, signatureContent,
  type SignatureKind, type SignatureState, type SignatureStatus,
} from "@/lib/hr-hours/staff.core"

type Db = PrismaClient
type Tx = Prisma.TransactionClient
export interface StaffCtx { companyId: string; userId: string }
export interface StaffSelf { companyId: string; userId: string; employeeId: string }
export type StaffResult<T = undefined> = { ok: true; value: T } | { ok: false; error: string }

class StaffFailure extends Error {
  constructor(readonly userMessage: string) { super(userMessage); this.name = "StaffFailure" }
}
const fail = (m: string): never => { throw new StaffFailure(m) }
async function inTx<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<StaffResult<T>> {
  try {
    return { ok: true, value: await db.$transaction(fn) }
  } catch (e) {
    if (e instanceof StaffFailure) return { ok: false, error: e.userMessage }
    throw e
  }
}
async function audit(tx: Tx, ctx: StaffCtx, action: "CREATED" | "UPDATED" | "DELETED", entityType: "EmployeeContractSignature" | "HrDepartment", entityId: string, detail: string) {
  await tx.historyLog.create({ data: { companyId: ctx.companyId, actorId: ctx.userId, action, entityType, entityId, detail } })
}
const CONTRACT_SELECT = { id: true, employeeId: true, type: true, startDate: true, endDate: true, weeklyMinutes: true, hourlyRateCents: true, monthlyBaseCents: true } as const
/** Jour de la société (AAAA-MM-JJ) : celui de son fuseau horaire (le même que la page des réglages). */
async function todayOf(db: Db | Tx, companyId: string, now: Date): Promise<string> {
  const settings = await db.companySettings.findFirst({ where: { companyId }, select: { timezone: true } })
  return localParts(now, safeTimeZone(settings?.timezone)).day
}
const hashOf = (d: { kind: string; title: string; terms: string; body: string }) => createHash("sha256").update(signatureContent(d)).digest("hex")
/** Verrou du contrat : la demande, la réponse et la modification du contrat passent l'une après l'autre. */
async function lockContract(tx: Tx, companyId: string, contractId: string): Promise<ContractLike> {
  const locked = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "employee_contracts" WHERE "id" = ${contractId} AND "companyId" = ${companyId} FOR UPDATE`
  if (!locked[0]) fail(STAFF_ERRORS.contract)
  const c = await tx.employeeContract.findFirst({ where: { id: contractId, companyId }, select: CONTRACT_SELECT })
  return (c ?? fail(STAFF_ERRORS.contract)) as ContractLike
}

// ───────────────────────────── signature : côté responsable ─────────────────────────────

/** Le responsable demande au salarié de signer son contrat ou un avenant. Les termes et le texte sont figés ici. */
export async function requestSignature(db: Db, ctx: StaffCtx, contractId: string, input: Parameters<typeof planSignatureRequest>[0] & { dueDate?: string }, now: Date = new Date()): Promise<StaffResult<{ id: string }>> {
  const plan = planSignatureRequest(input)
  if (!plan.ok) return plan
  const d = plan.value
  return inTx(db, async (tx) => {
    // Lot 29 : date limite facultative, contrôlée avec le jour de la société.
    const todayKey = await todayOf(tx, ctx.companyId, now)
    const due = planDueDate(input.dueDate ?? "", todayKey)
    if (!due.ok) fail(due.error)
    const dueDate = due.ok && due.value ? parseDay(due.value) : null
    const contract = await lockContract(tx, ctx.companyId, contractId)
    const employee = await tx.employee.findFirst({ where: { id: contract.employeeId, companyId: ctx.companyId, active: true }, select: { id: true, userId: true } })
    const e = employee ?? fail(STAFF_ERRORS.employee)
    // Lot 27 : une demande en attente au plus pour le contrat ou un avenant, et une au plus pour une attestation.
    const attestation = d.kind === "ATTESTATION"
    const group = attestation ? ("ATTESTATION" as const) : { in: ["CONTRACT" as const, "AMENDMENT" as const] }
    // Lot 29 : une demande dont le délai est dépassé ne bloque pas un nouvel envoi : elle est retirée, avec une trace.
    const stale = await tx.employeeContractSignature.findMany({ where: { companyId: ctx.companyId, contractId: contract.id, status: "PENDING", kind: group }, select: { id: true, status: true, dueDate: true } })
    for (const old of stale.filter((x) => isExpired(x, todayKey))) {
      await tx.employeeContractSignature.updateMany({ where: { id: old.id, companyId: ctx.companyId, status: "PENDING" }, data: { status: "WITHDRAWN", respondedAt: now } })
      await audit(tx, ctx, "UPDATED", "EmployeeContractSignature", old.id, "Demande au délai dépassé retirée avant un nouvel envoi.")
    }
    const pending = await tx.employeeContractSignature.count({ where: { companyId: ctx.companyId, contractId: contract.id, status: "PENDING", kind: group } })
    if (pending > 0) fail(attestation ? STAFF_ERRORS.pendingAttestation : STAFF_ERRORS.pending)
    // Une attestation ne fige pas les termes du contrat : elle ne devient pas « à refaire » quand le contrat change.
    const terms = attestation ? "" : contractTerms(contract)
    const created = await tx.employeeContractSignature.create({
      data: { companyId: ctx.companyId, contractId: contract.id, employeeId: e.id, kind: d.kind, title: d.title, body: d.body, terms, contentHash: hashOf({ ...d, terms }), requestedById: ctx.userId, dueDate },
      select: { id: true },
    })
    await audit(tx, ctx, "CREATED", "EmployeeContractSignature", created.id, d.kind === "AMENDMENT" ? "Signature d'un avenant demandée au salarié." : attestation ? "Signature d'une attestation demandée au salarié." : "Signature du contrat demandée au salarié.")
    if (e.userId !== ctx.userId) await tx.notification.create({ data: {
      userId: e.userId, companyId: ctx.companyId, type: "AUTOMATION",
      title: "Document à signer", message: "Votre responsable vous demande de lire et de signer un document de votre contrat.", link: "/mon-contrat",
    } })
    return { id: created.id }
  })
}
/** Le responsable retire une demande restée sans réponse. */
export async function withdrawSignature(db: Db, ctx: StaffCtx, signatureId: string): Promise<StaffResult> {
  return inTx(db, async (tx) => {
    const n = await tx.employeeContractSignature.updateMany({ where: { id: signatureId, companyId: ctx.companyId, status: "PENDING" }, data: { status: "WITHDRAWN", respondedAt: new Date() } })
    if (n.count !== 1) {
      const exists = await tx.employeeContractSignature.count({ where: { id: signatureId, companyId: ctx.companyId } })
      fail(exists ? STAFF_ERRORS.notPending : STAFF_ERRORS.request)
    }
    await audit(tx, ctx, "UPDATED", "EmployeeContractSignature", signatureId, "Demande de signature retirée.")
    return undefined
  })
}
/** Avant la suppression d'un contrat (lot 1) : refus s'il a été signé ; sinon ses demandes non signées partent avec lui. */
export async function releaseContractSignatures(tx: Tx, companyId: string, contractId: string): Promise<string | null> {
  const signed = await tx.employeeContractSignature.count({ where: { companyId, contractId, status: "SIGNED" } })
  if (signed > 0) return STAFF_ERRORS.signedContract
  // Codes de signature (empreintes) des demandes non signées : partent avec elles.
  await tx.contractSignatureOtp.deleteMany({ where: { companyId, signature: { contractId } } })
  await tx.employeeContractSignature.deleteMany({ where: { companyId, contractId } })
  return null
}

export interface SignatureRow {
  id: string; contractId: string; kind: SignatureKind; title: string; body: string; terms: string; contentHash: string; status: SignatureStatus
  requestedAt: Date; respondedAt: Date | null; signerName: string | null; declineReason: string | null; dueDate: Date | null
  signMethod: "NAME_ONLY" | "EMAIL_OTP" | null; signerEmail: string | null; otpVerifiedAt: Date | null
  employerSignerName: string | null; employerSignedAt: Date | null; deliveredAt: Date | null
}
const SIGNATURE_SELECT = {
  id: true, contractId: true, kind: true, title: true, body: true, terms: true, contentHash: true, status: true, requestedAt: true, respondedAt: true, signerName: true, declineReason: true, dueDate: true,
  signMethod: true, signerEmail: true, otpVerifiedAt: true, employerSignerName: true, employerSignedAt: true, deliveredAt: true,
} as const
/** Demandes de signature des contrats d'un salarié, les plus récentes d'abord (fiche de l'employé, côté responsable). */
export async function listEmployeeSignatures(db: Db, companyId: string, employeeId: string): Promise<SignatureRow[]> {
  return db.employeeContractSignature.findMany({ where: { companyId, employeeId }, orderBy: [{ requestedAt: "desc" }, { id: "desc" }], take: 200, select: SIGNATURE_SELECT })
}
/** Dernière demande de chaque contrat de la société (page Contrats) : état seulement, sans texte. */
export async function latestSignatureByContract(db: Db, companyId: string): Promise<Map<string, { status: SignatureStatus; terms: string; dueDate: Date | null }>> {
  const rows = await db.employeeContractSignature.findMany({ where: { companyId, status: { not: "WITHDRAWN" }, kind: { in: ["CONTRACT", "AMENDMENT"] } }, orderBy: [{ requestedAt: "desc" }, { id: "desc" }], take: 5000, select: { contractId: true, status: true, terms: true, dueDate: true } })
  const map = new Map<string, { status: SignatureStatus; terms: string; dueDate: Date | null }>()
  for (const r of rows) if (!map.has(r.contractId)) map.set(r.contractId, { status: r.status, terms: r.terms, dueDate: r.dueDate })
  return map
}

// ───────────────────────────── lot 28 : page des signatures ─────────────────────────────

export interface CompanySignatureRow {
  id: string; kind: SignatureKind; title: string; status: SignatureStatus; state: SignatureState; contentHash: string
  requestedAt: Date; respondedAt: Date | null; signerName: string | null; declineReason: string | null; dueDate: Date | null
  employeeId: string; employee: string; employeeActive: boolean; lastReminderAt: Date | null
}
export interface CompanySignaturesView { rows: CompanySignatureRow[]; counts: Record<SignatureStatus, number> }
/** Demandes de signature de toute la société, les plus récentes d'abord ; filtre facultatif sur l'état enregistré. */
export async function listCompanySignatures(db: Db, companyId: string, status: SignatureStatus | null, now: Date = new Date()): Promise<CompanySignaturesView> {
  const [found, grouped, todayKey] = await Promise.all([
    db.employeeContractSignature.findMany({
      where: { companyId, ...(status ? { status } : {}) }, orderBy: [{ requestedAt: "desc" }, { id: "desc" }], take: 500,
      select: {
        id: true, kind: true, title: true, status: true, terms: true, contentHash: true, requestedAt: true, respondedAt: true, signerName: true, declineReason: true, dueDate: true, employeeId: true,
        employee: { select: { firstName: true, lastName: true, active: true } }, contract: { select: CONTRACT_SELECT },
      },
    }),
    db.employeeContractSignature.groupBy({ by: ["status"], where: { companyId }, _count: { _all: true } }),
    todayOf(db, companyId, now),
  ])
  const pendingIds = found.filter((r) => r.status === "PENDING").map((r) => r.id)
  const reminders = pendingIds.length === 0 ? [] : await db.historyLog.findMany({
    where: { companyId, entityType: "EmployeeContractSignature", entityId: { in: pendingIds }, detail: REMINDER_DETAIL },
    orderBy: { createdAt: "desc" }, select: { entityId: true, createdAt: true },
  })
  const last = new Map<string, Date>()
  for (const r of reminders) if (r.entityId && !last.has(r.entityId)) last.set(r.entityId, r.createdAt)
  const counts: Record<SignatureStatus, number> = { PENDING: 0, SIGNED: 0, DECLINED: 0, WITHDRAWN: 0 }
  for (const g of grouped) counts[g.status as SignatureStatus] = g._count._all
  return {
    counts,
    rows: found.map((r) => ({
      id: r.id, kind: r.kind as SignatureKind, title: r.title, status: r.status as SignatureStatus, contentHash: r.contentHash,
      state: signatureState({ status: r.status as SignatureStatus, terms: r.terms, kind: r.kind, dueDate: r.dueDate }, contractTerms(r.contract as ContractLike), todayKey),
      requestedAt: r.requestedAt, respondedAt: r.respondedAt, signerName: r.signerName, declineReason: r.declineReason, dueDate: r.dueDate,
      employeeId: r.employeeId, employee: `${r.employee.lastName} ${r.employee.firstName}`.trim(), employeeActive: r.employee.active, lastReminderAt: last.get(r.id) ?? null,
    })),
  }
}
/** Le responsable relance le salarié pour une demande restée sans réponse (24 heures au moins entre deux relances). */
export async function remindSignature(db: Db, ctx: StaffCtx, signatureId: string, now: Date): Promise<StaffResult> {
  return inTx(db, async (tx) => {
    const locked = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "employee_contract_signatures" WHERE "id" = ${signatureId} AND "companyId" = ${ctx.companyId} FOR UPDATE`
    if (!locked[0]) fail(STAFF_ERRORS.request)
    const s = await tx.employeeContractSignature.findFirst({ where: { id: signatureId, companyId: ctx.companyId }, select: { id: true, status: true, employeeId: true, dueDate: true } })
    const sig = s ?? fail(STAFF_ERRORS.request)
    if (sig.status !== "PENDING") fail(STAFF_ERRORS.notPending)
    if (isExpired(sig, await todayOf(tx, ctx.companyId, now))) fail(STAFF_ERRORS.expiredReminder)
    const employee = await tx.employee.findFirst({ where: { id: sig.employeeId, companyId: ctx.companyId, active: true }, select: { userId: true } })
    const e = employee ?? fail(STAFF_ERRORS.employee)
    if (e.userId === ctx.userId) fail(STAFF_ERRORS.reminderSelf)
    const previous = await tx.historyLog.findFirst({ where: { companyId: ctx.companyId, entityType: "EmployeeContractSignature", entityId: sig.id, detail: REMINDER_DETAIL }, orderBy: { createdAt: "desc" }, select: { createdAt: true } })
    if (!reminderAllowed(previous?.createdAt ?? null, now)) fail(STAFF_ERRORS.reminderTooSoon)
    await tx.historyLog.create({ data: { companyId: ctx.companyId, actorId: ctx.userId, action: "UPDATED", entityType: "EmployeeContractSignature", entityId: sig.id, detail: REMINDER_DETAIL, createdAt: now } })
    await tx.notification.create({ data: {
      userId: e.userId, companyId: ctx.companyId, type: "AUTOMATION",
      title: "Rappel : document à signer", message: "Un document vous attend toujours : lisez-le puis signez-le ou refusez-le.", link: "/mon-contrat",
    } })
    return undefined
  })
}

// ───────────────────────────── signature : côté salarié ─────────────────────────────

async function lockMine(tx: Tx, self: StaffSelf, signatureId: string) {
  const locked = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "employee_contract_signatures" WHERE "id" = ${signatureId} AND "companyId" = ${self.companyId} AND "employeeId" = ${self.employeeId} FOR UPDATE`
  if (!locked[0]) fail(STAFF_ERRORS.request)
  const s = await tx.employeeContractSignature.findFirst({ where: { id: signatureId, companyId: self.companyId, employeeId: self.employeeId }, select: { id: true, contractId: true, status: true, terms: true, requestedById: true, kind: true, dueDate: true } })
  const row = s ?? fail(STAFF_ERRORS.request)
  if (row.status !== "PENDING") fail(STAFF_ERRORS.notPending)
  return row
}
/** Prévient le responsable qui a fait la demande, s'il a toujours une fiche active d'administrateur dans la société. */
async function notifyRequester(tx: Tx, self: StaffSelf, requestedById: string, title: string, message: string) {
  if (requestedById === self.userId) return
  const still = await tx.employee.findFirst({ where: { userId: requestedById, companyId: self.companyId, active: true, role: { in: ["ADMIN", "SUPER_ADMIN"] } }, select: { id: true } })
  if (still) await tx.notification.create({ data: { userId: requestedById, companyId: self.companyId, type: "AUTOMATION", title, message, link: "/planning-horaire/signatures" } })
}
/** Le salarié signe : case d'accord cochée, nom retapé conforme à sa fiche, contrat inchangé depuis la demande. */
/** Preuve d'identité jointe (drapeau CONTRACT_SIGNATURE_OTP_ENABLED) : `challengeId` = code vérifié, consommé ici. */
export interface SignProof { method: "EMAIL_OTP" | "NAME_ONLY"; email?: string; challengeId?: string }
export async function signMine(db: Db, self: StaffSelf, signatureId: string, input: { name: string; accept: boolean }, now: Date, proof?: SignProof): Promise<StaffResult> {
  if (!input.accept) return { ok: false, error: STAFF_ERRORS.accept }
  return inTx(db, async (tx) => {
    const s = await lockMine(tx, self, signatureId)
    // Lot 29 : après la date limite, le document ne peut plus être signé (le refus reste possible).
    if (isExpired(s, await todayOf(tx, self.companyId, now))) fail(STAFF_ERRORS.expired)
    const me = await tx.employee.findFirst({ where: { id: self.employeeId, companyId: self.companyId, userId: self.userId, active: true }, select: { firstName: true, lastName: true } })
    const fiche = me ?? fail(STAFF_ERRORS.request)
    if (!nameMatches(input.name, fiche.firstName, fiche.lastName)) fail(STAFF_ERRORS.name)
    const contract = await lockContract(tx, self.companyId, s.contractId)
    if (isContractKind(s.kind) && contractTerms(contract) !== s.terms) fail(STAFF_ERRORS.changed)
    // Code vérifié juste avant : il est consommé ici, une seule fois, s'il n'a pas expiré entre-temps.
    if (proof?.method === "EMAIL_OTP") {
      const used = await tx.contractSignatureOtp.updateMany({ where: { id: proof.challengeId ?? "", signatureId: s.id, companyId: self.companyId, userId: self.userId, consumedAt: null, expiresAt: { gt: now } }, data: { consumedAt: now } })
      if (used.count !== 1) fail(STAFF_ERRORS.otpConsumed)
    }
    const proofData = !proof ? {} : proof.method === "EMAIL_OTP" ? { signMethod: "EMAIL_OTP" as const, signerEmail: proof.email ?? null, otpVerifiedAt: now } : { signMethod: "NAME_ONLY" as const }
    const n = await tx.employeeContractSignature.updateMany({
      where: { id: s.id, companyId: self.companyId, employeeId: self.employeeId, status: "PENDING" },
      data: { status: "SIGNED", respondedAt: now, signerUserId: self.userId, signerName: input.name.replace(/\s+/g, " ").trim().slice(0, 120), ...proofData },
    })
    if (n.count !== 1) fail(STAFF_ERRORS.notPending)
    await audit(tx, self, "UPDATED", "EmployeeContractSignature", s.id, "Document signé par le salarié.")
    await notifyRequester(tx, self, s.requestedById, "Document signé", "Un salarié a signé le document que vous lui aviez envoyé.")
    return undefined
  })
}
/** Le salarié refuse de signer, avec un motif facultatif. */
export async function declineMine(db: Db, self: StaffSelf, signatureId: string, reason: string, now: Date): Promise<StaffResult> {
  const plan = planDecline(reason)
  if (!plan.ok) return plan
  return inTx(db, async (tx) => {
    const s = await lockMine(tx, self, signatureId)
    const n = await tx.employeeContractSignature.updateMany({ where: { id: s.id, companyId: self.companyId, employeeId: self.employeeId, status: "PENDING" }, data: { status: "DECLINED", respondedAt: now, declineReason: plan.value || null } })
    if (n.count !== 1) fail(STAFF_ERRORS.notPending)
    await audit(tx, self, "UPDATED", "EmployeeContractSignature", s.id, "Signature refusée par le salarié.")
    await notifyRequester(tx, self, s.requestedById, "Signature refusée", "Un salarié a refusé de signer le document que vous lui aviez envoyé.")
    return undefined
  })
}
/** « Mon contrat » : les contrats de la fiche de la session et les demandes qui la concernent (jamais celles retirées). */
export async function getMyContractView(db: Db, self: StaffSelf): Promise<{ contracts: ContractLike[]; signatures: SignatureRow[] }> {
  const [contracts, signatures] = await Promise.all([
    db.employeeContract.findMany({ where: { companyId: self.companyId, employeeId: self.employeeId }, orderBy: [{ startDate: "desc" }], take: 50, select: CONTRACT_SELECT }),
    db.employeeContractSignature.findMany({ where: { companyId: self.companyId, employeeId: self.employeeId, status: { not: "WITHDRAWN" } }, orderBy: [{ requestedAt: "desc" }, { id: "desc" }], take: 100, select: SIGNATURE_SELECT }),
  ])
  return { contracts: contracts as ContractLike[], signatures }
}

// ───────────────────────────── services ─────────────────────────────

async function departmentOf(tx: Tx, companyId: string, departmentId: string) {
  const d = await tx.hrDepartment.findFirst({ where: { id: departmentId, companyId }, select: { id: true, name: true } })
  return d ?? fail(STAFF_ERRORS.department)
}
async function guardName(tx: Tx, companyId: string, name: string, exceptId?: string) {
  const all = await tx.hrDepartment.findMany({ where: { companyId }, select: { id: true, name: true } })
  if (all.some((d) => d.id !== exceptId && sameDepartmentName(d.name, name))) fail(STAFF_ERRORS.departmentTaken)
  return all.length
}
async function lockCompanyDepartments(tx: Tx, companyId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`hr-departments:${companyId}`}))`
}
export async function createDepartment(db: Db, ctx: StaffCtx, rawName: string): Promise<StaffResult<{ id: string }>> {
  const plan = planDepartmentName(rawName)
  if (!plan.ok) return plan
  return inTx(db, async (tx) => {
    await lockCompanyDepartments(tx, ctx.companyId)
    const count = await guardName(tx, ctx.companyId, plan.value)
    if (count >= MAX_DEPARTMENTS) fail(STAFF_ERRORS.tooManyDepartments)
    const d = await tx.hrDepartment.create({ data: { companyId: ctx.companyId, name: plan.value, createdById: ctx.userId }, select: { id: true } })
    await audit(tx, ctx, "CREATED", "HrDepartment", d.id, "Service créé.")
    return { id: d.id }
  })
}
export async function renameDepartment(db: Db, ctx: StaffCtx, departmentId: string, rawName: string): Promise<StaffResult> {
  const plan = planDepartmentName(rawName)
  if (!plan.ok) return plan
  return inTx(db, async (tx) => {
    await lockCompanyDepartments(tx, ctx.companyId)
    const d = await departmentOf(tx, ctx.companyId, departmentId)
    await guardName(tx, ctx.companyId, plan.value, d.id)
    await tx.hrDepartment.updateMany({ where: { id: d.id, companyId: ctx.companyId }, data: { name: plan.value } })
    await audit(tx, ctx, "UPDATED", "HrDepartment", d.id, "Service renommé.")
    return undefined
  })
}
/** Supprime un service : ses salariés restent, simplement sans service. */
export async function deleteDepartment(db: Db, ctx: StaffCtx, departmentId: string): Promise<StaffResult> {
  return inTx(db, async (tx) => {
    await lockCompanyDepartments(tx, ctx.companyId)
    const d = await departmentOf(tx, ctx.companyId, departmentId)
    await tx.employeeDepartment.deleteMany({ where: { companyId: ctx.companyId, departmentId: d.id } })
    await tx.hrDepartment.deleteMany({ where: { id: d.id, companyId: ctx.companyId } })
    await audit(tx, ctx, "DELETED", "HrDepartment", d.id, "Service supprimé.")
    return undefined
  })
}
/** Range un salarié dans un service, ou le retire de tout service (`departmentId` vide). */
export async function assignDepartment(db: Db, ctx: StaffCtx, employeeId: string, departmentId: string): Promise<StaffResult> {
  return inTx(db, async (tx) => {
    const e = await tx.employee.findFirst({ where: { id: employeeId, companyId: ctx.companyId }, select: { id: true } })
    const employee = e ?? fail(STAFF_ERRORS.departmentEmployee)
    if (!departmentId) {
      await tx.employeeDepartment.deleteMany({ where: { employeeId: employee.id, companyId: ctx.companyId } })
      await audit(tx, ctx, "UPDATED", "HrDepartment", employee.id, "Salarié retiré de son service.")
      return undefined
    }
    const d = await departmentOf(tx, ctx.companyId, departmentId)
    await tx.employeeDepartment.deleteMany({ where: { employeeId: employee.id, companyId: ctx.companyId } })
    await tx.employeeDepartment.create({ data: { employeeId: employee.id, companyId: ctx.companyId, departmentId: d.id, assignedById: ctx.userId } })
    await audit(tx, ctx, "UPDATED", "HrDepartment", d.id, "Salarié rangé dans le service.")
    return undefined
  })
}
export interface DepartmentsView {
  departments: { id: string; name: string; members: number }[]
  employees: { id: string; firstName: string; lastName: string; jobTitle: string | null; departmentId: string | null }[]
}
/** Services de la société et salariés ACTIFS avec leur service. */
export async function getDepartmentsView(db: Db, companyId: string): Promise<DepartmentsView> {
  const [departments, employees] = await Promise.all([
    db.hrDepartment.findMany({ where: { companyId }, orderBy: [{ name: "asc" }], take: MAX_DEPARTMENTS, select: { id: true, name: true } }),
    db.employee.findMany({ where: { companyId, active: true }, orderBy: [{ lastName: "asc" }, { firstName: "asc" }], take: 2000, select: { id: true, firstName: true, lastName: true, jobTitle: true, departmentLink: { select: { departmentId: true } } } }),
  ])
  const rows = employees.map((e) => ({ id: e.id, firstName: e.firstName, lastName: e.lastName, jobTitle: e.jobTitle, departmentId: e.departmentLink?.departmentId ?? null }))
  return { departments: departments.map((d) => ({ ...d, members: rows.filter((e) => e.departmentId === d.id).length })), employees: rows }
}
/** Service d'un salarié (fiche de l'employé), ou `null`. */
export async function departmentOfEmployee(db: Db, companyId: string, employeeId: string): Promise<string | null> {
  const link = await db.employeeDepartment.findFirst({ where: { employeeId, companyId }, select: { department: { select: { name: true } } } })
  return link?.department.name ?? null
}

// ───────────────────────────── lot 13 : document signé, pour son PDF ─────────────────────────────

export interface SignedDocument {
  id: string; kind: SignatureKind; title: string; body: string; terms: string; contentHash: string
  requestedAt: Date; respondedAt: Date; signerName: string; employeeName: string; companyName: string
  /** Signature avec code (drapeau CONTRACT_SIGNATURE_OTP_ENABLED) ; vides pour une signature d'avant. */
  signMethod: "NAME_ONLY" | "EMAIL_OTP" | null; signerEmail: string | null; otpVerifiedAt: Date | null
  employerSignerName: string | null; employerSignedAt: Date | null
}
/** Document SIGNÉ d'une société, avec son contenu figé. `employeeId` fourni : seulement s'il appartient à ce salarié
 * (espace du salarié). `null` si absent, pas signé, d'une autre société, ou si l'empreinte ne correspond plus au
 * contenu enregistré (le PDF n'est alors pas produit). */
export async function getSignedDocument(db: Db, scope: { companyId: string; employeeId?: string }, signatureId: string): Promise<SignedDocument | null> {
  const s = await db.employeeContractSignature.findFirst({
    where: { id: signatureId, companyId: scope.companyId, status: "SIGNED", ...(scope.employeeId ? { employeeId: scope.employeeId } : {}) },
    select: { id: true, kind: true, title: true, body: true, terms: true, contentHash: true, requestedAt: true, respondedAt: true, signerName: true, signMethod: true, signerEmail: true, otpVerifiedAt: true, employerSignerName: true, employerSignedAt: true, employee: { select: { firstName: true, lastName: true, company: { select: { name: true } } } } },
  })
  if (!s || !s.respondedAt || !s.signerName || hashOf(s) !== s.contentHash) return null
  return { id: s.id, kind: s.kind, title: s.title, body: s.body, terms: s.terms, contentHash: s.contentHash, requestedAt: s.requestedAt, respondedAt: s.respondedAt, signerName: s.signerName, employeeName: `${s.employee.firstName} ${s.employee.lastName}`, companyName: s.employee.company.name,
    signMethod: s.signMethod, signerEmail: s.signerEmail, otpVerifiedAt: s.otpVerifiedAt, employerSignerName: s.employerSignerName, employerSignedAt: s.employerSignedAt }
}
