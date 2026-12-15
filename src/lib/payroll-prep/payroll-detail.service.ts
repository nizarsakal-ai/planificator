/**
 * Heures RH, lot 4 : acomptes sur salaire et réglages de l'export pour le logiciel de paie. Toute lecture et écriture est
 * bornée par `ctx.companyId` (session) ; chaque écriture est journalisée (HistoryLog) dans sa transaction, sans montant
 * ni nom de salarié.
 *
 * Acomptes et clôture : un acompte appartient à un mois de paie. Toute écriture verrouille d'abord la période de pré-paie
 * de ce mois si elle existe : clôturée ⇒ refus ; ouverte ⇒ la période est « touchée » sous son verrou, si bien qu'une
 * clôture concurrente échoue en conflit de sérialisation et repart sur un instantané neuf (même mécanisme que les primes).
 */
import { Prisma, type PrismaClient } from "@prisma/client"
import {
  MAX_PENDING_SELF_ADVANCES, PAYROLL_DETAIL_ERRORS, PAYROLL_ELEMENTS, isPayrollElement, planAdvance, planCode, selfAdvanceMonths,
  type AdvanceStatus, type PayrollElement,
} from "@/lib/payroll-prep/payroll-detail.core"

import type { HoursRules } from "@/lib/hr-hours/hours-rules.core"
type Db = PrismaClient
type Tx = Prisma.TransactionClient
export interface PayrollDetailCtx { companyId: string; userId: string }
export type PayrollDetailResult<T = undefined> = { ok: true; value: T } | { ok: false; error: string }

class PayrollDetailFailure extends Error {
  constructor(readonly userMessage: string) { super(userMessage); this.name = "PayrollDetailFailure" }
}
const fail = (m: string): never => { throw new PayrollDetailFailure(m) }
async function inTx<T>(db: Db, fn: (tx: Tx) => Promise<T>, duplicate: string = PAYROLL_DETAIL_ERRORS.duplicateNumber): Promise<PayrollDetailResult<T>> {
  try {
    return { ok: true, value: await db.$transaction(fn) }
  } catch (e) {
    if (e instanceof PayrollDetailFailure) return { ok: false, error: e.userMessage }
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return { ok: false, error: duplicate }
    throw e
  }
}
async function audit(tx: Tx, ctx: PayrollDetailCtx, action: "CREATED" | "UPDATED" | "STATUS_CHANGED" | "DELETED", entityType: "SalaryAdvance" | "PayrollExport", entityId: string, detail: string) {
  await tx.historyLog.create({ data: { companyId: ctx.companyId, actorId: ctx.userId, action, entityType, entityId, detail } })
}

/** Verrouille la période de pré-paie du mois si elle existe ; refuse si elle est clôturée, la « touche » si elle est ouverte. */
async function guardMonth(tx: Tx, companyId: string, year: number, month: number) {
  const rows = await tx.$queryRaw<{ id: string; status: string }[]>`
    SELECT "id", "status"::text AS "status" FROM "payroll_periods" WHERE "companyId" = ${companyId} AND "year" = ${year} AND "month" = ${month} FOR UPDATE`
  const p = rows[0]
  if (!p) return
  if (p.status !== "OPEN") fail(PAYROLL_DETAIL_ERRORS.closed)
  await tx.$executeRaw`UPDATE "payroll_periods" SET "updatedAt" = CURRENT_TIMESTAMP WHERE "id" = ${p.id} AND "companyId" = ${companyId} AND "status" = 'OPEN'`
}

// ───────────────────────────── acomptes ─────────────────────────────

export async function createAdvance(db: Db, ctx: PayrollDetailCtx, employeeId: string, input: Parameters<typeof planAdvance>[0]): Promise<PayrollDetailResult<{ id: string }>> {
  const plan = planAdvance(input)
  if (!plan.ok) return plan
  const d = plan.value
  return inTx(db, async (tx) => {
    const e = (await tx.employee.findFirst({ where: { id: employeeId, companyId: ctx.companyId, active: true }, select: { id: true } })) ?? fail(PAYROLL_DETAIL_ERRORS.employee)
    await guardMonth(tx, ctx.companyId, d.year, d.month)
    const a = await tx.salaryAdvance.create({ data: { companyId: ctx.companyId, employeeId: e.id, year: d.year, month: d.month, amountCents: d.amountCents, note: d.note, createdById: ctx.userId }, select: { id: true } })
    await audit(tx, ctx, "CREATED", "SalaryAdvance", a.id, "Demande d'acompte enregistrée.")
    return { id: a.id }
  })
}

async function lockAdvance(tx: Tx, ctx: PayrollDetailCtx, advanceId: string) {
  const rows = await tx.$queryRaw<{ id: string; year: number; month: number; status: AdvanceStatus; employeeId: string; createdById: string }[]>`
    SELECT "id", "year", "month", "status"::text AS "status", "employeeId", "createdById" FROM "salary_advances" WHERE "id" = ${advanceId} AND "companyId" = ${ctx.companyId} FOR UPDATE`
  return rows[0] ?? fail(PAYROLL_DETAIL_ERRORS.notFound)
}

export async function decideAdvance(db: Db, ctx: PayrollDetailCtx, advanceId: string, decision: "APPROVED" | "REJECTED", now: Date): Promise<PayrollDetailResult> {
  return inTx(db, async (tx) => {
    const a = await lockAdvance(tx, ctx, advanceId)
    if (a.status !== "PENDING") fail(PAYROLL_DETAIL_ERRORS.decided)
    await guardMonth(tx, ctx.companyId, a.year, a.month)
    await tx.salaryAdvance.update({ where: { id: a.id }, data: { status: decision, decidedById: ctx.userId, decidedAt: now } })
    await audit(tx, ctx, "STATUS_CHANGED", "SalaryAdvance", a.id, decision === "APPROVED" ? "Acompte accordé." : "Acompte refusé.")
    // Lot 9 : le salarié est prévenu de la décision (notification interne, sans montant).
    const employee = await tx.employee.findFirst({ where: { id: a.employeeId, companyId: ctx.companyId }, select: { userId: true } })
    if (employee && employee.userId !== ctx.userId) {
      await tx.notification.create({ data: {
        userId: employee.userId, companyId: ctx.companyId, type: decision === "APPROVED" ? "EXPENSE_APPROVED" : "EXPENSE_REJECTED",
        title: decision === "APPROVED" ? "Acompte accordé" : "Acompte refusé",
        message: decision === "APPROVED" ? "Votre demande d'acompte a été accordée : il sera retenu sur la paie du mois choisi." : "Votre demande d'acompte a été refusée.",
        link: "/mes-acomptes",
      } })
    }
    return undefined
  })
}

// ───────────────────────────── acomptes demandés par le salarié (lot 9) ─────────────────────────────

export interface AdvanceSelf { companyId: string; userId: string; employeeId: string }
/** Administrateurs actifs de la société, destinataires des demandes d'acompte (notification interne). */
async function advanceRecipients(tx: Tx, companyId: string): Promise<string[]> {
  const admins = await tx.user.findMany({ where: { active: true, OR: [{ companyId, role: "ADMIN" }, { employeeProfiles: { some: { companyId, active: true, role: "ADMIN" } } }] }, take: 200, select: { id: true } })
  return admins.map((u) => u.id).sort()
}
/**
 * Le salarié connecté demande un acompte pour lui-même : mois en cours ou suivant, 3 demandes en attente au plus. La fiche
 * vient de la session, jamais du formulaire ; la demande naît « en attente » et suit ensuite le circuit du responsable.
 */
export async function requestMyAdvance(db: Db, self: AdvanceSelf, input: Parameters<typeof planAdvance>[0], today: Date): Promise<PayrollDetailResult<{ id: string }>> {
  const plan = planAdvance(input)
  if (!plan.ok) return plan
  const d = plan.value
  if (!selfAdvanceMonths(today).includes(input.month)) return { ok: false, error: PAYROLL_DETAIL_ERRORS.selfMonth }
  return inTx(db, async (tx) => {
    // Verrou de la fiche : deux demandes simultanées ne dépassent pas le plafond.
    const locked = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "employees" WHERE "id" = ${self.employeeId} AND "companyId" = ${self.companyId} AND "userId" = ${self.userId} AND "active" = true FOR UPDATE`
    if (!locked[0]) fail(PAYROLL_DETAIL_ERRORS.employee)
    const pending = await tx.salaryAdvance.count({ where: { companyId: self.companyId, employeeId: self.employeeId, status: "PENDING" } })
    if (pending >= MAX_PENDING_SELF_ADVANCES) fail(PAYROLL_DETAIL_ERRORS.tooMany)
    await guardMonth(tx, self.companyId, d.year, d.month)
    const a = await tx.salaryAdvance.create({ data: { companyId: self.companyId, employeeId: self.employeeId, year: d.year, month: d.month, amountCents: d.amountCents, note: d.note, createdById: self.userId }, select: { id: true } })
    await audit(tx, self, "CREATED", "SalaryAdvance", a.id, "Demande d'acompte faite par le salarié.")
    const recipients = (await advanceRecipients(tx, self.companyId)).filter((userId) => userId !== self.userId)
    if (recipients.length > 0) await tx.notification.createMany({ data: recipients.map((userId) => ({
      userId, companyId: self.companyId, type: "EXPENSE_SUBMITTED" as const,
      title: "Demande d'acompte", message: "Un salarié demande un acompte sur salaire : accordez-le ou refusez-le.", link: "/planning-horaire/acomptes",
    })) })
    return { id: a.id }
  })
}
/** Le salarié retire une demande qu'il a faite lui-même, tant qu'elle attend une décision et que la paie du mois est ouverte. */
export async function cancelMyAdvance(db: Db, self: AdvanceSelf, advanceId: string): Promise<PayrollDetailResult> {
  return inTx(db, async (tx) => {
    const a = await lockAdvance(tx, self, advanceId)
    if (a.employeeId !== self.employeeId) fail(PAYROLL_DETAIL_ERRORS.notFound)
    if (a.status !== "PENDING" || a.createdById !== self.userId) fail(PAYROLL_DETAIL_ERRORS.notYours)
    await guardMonth(tx, self.companyId, a.year, a.month)
    const d = await tx.salaryAdvance.deleteMany({ where: { id: a.id, companyId: self.companyId, employeeId: self.employeeId, status: "PENDING" } })
    if (d.count !== 1) fail(PAYROLL_DETAIL_ERRORS.notFound)
    await audit(tx, self, "DELETED", "SalaryAdvance", a.id, "Demande d'acompte retirée par le salarié.")
    return undefined
  })
}
export interface MyAdvanceRow { id: string; year: number; month: number; amountCents: string; note: string | null; status: AdvanceStatus; createdAt: Date; cancellable: boolean }
/** Les 50 acomptes les plus récents du salarié connecté ; `cancellable` = en attente, demandé par lui, paie du mois ouverte. */
export async function listMyAdvances(db: Db, self: AdvanceSelf): Promise<MyAdvanceRow[]> {
  const [advances, closed] = await Promise.all([
    db.salaryAdvance.findMany({ where: { companyId: self.companyId, employeeId: self.employeeId }, orderBy: [{ year: "desc" }, { month: "desc" }, { createdAt: "desc" }, { id: "asc" }], take: 50, select: { id: true, year: true, month: true, amountCents: true, note: true, status: true, createdAt: true, createdById: true } }),
    db.payrollPeriod.findMany({ where: { companyId: self.companyId, status: "CLOSED" }, select: { year: true, month: true } }),
  ])
  const frozen = new Set(closed.map((p) => p.year * 12 + p.month))
  return advances.map((a) => ({
    id: a.id, year: a.year, month: a.month, amountCents: a.amountCents.toString(), note: a.note, status: a.status, createdAt: a.createdAt,
    cancellable: a.status === "PENDING" && a.createdById === self.userId && !frozen.has(a.year * 12 + a.month),
  }))
}

/** Suppression (erreur de saisie, changement d'avis) : possible à tout statut tant que la pré-paie du mois n'est pas clôturée. */
export async function deleteAdvance(db: Db, ctx: PayrollDetailCtx, advanceId: string): Promise<PayrollDetailResult> {
  return inTx(db, async (tx) => {
    const a = await lockAdvance(tx, ctx, advanceId)
    await guardMonth(tx, ctx.companyId, a.year, a.month)
    const d = await tx.salaryAdvance.deleteMany({ where: { id: a.id, companyId: ctx.companyId } })
    if (d.count !== 1) fail(PAYROLL_DETAIL_ERRORS.notFound)
    await audit(tx, ctx, "DELETED", "SalaryAdvance", a.id, "Acompte supprimé.")
    return undefined
  })
}

export interface AdvanceRow { id: string; employee: string; year: number; month: number; amountCents: string; note: string | null; status: AdvanceStatus; createdAt: Date; locked: boolean }
/** 300 acomptes les plus récents (mois de paie puis saisie) ; `locked` = pré-paie du mois clôturée. */
export async function listAdvances(db: Db, companyId: string): Promise<{ rows: AdvanceRow[]; employees: { id: string; label: string }[] }> {
  const [advances, closed, employees] = await Promise.all([
    db.salaryAdvance.findMany({ where: { companyId }, orderBy: [{ year: "desc" }, { month: "desc" }, { createdAt: "desc" }, { id: "asc" }], take: 300, select: { id: true, year: true, month: true, amountCents: true, note: true, status: true, createdAt: true, employee: { select: { firstName: true, lastName: true } } } }),
    db.payrollPeriod.findMany({ where: { companyId, status: "CLOSED" }, select: { year: true, month: true } }),
    db.employee.findMany({ where: { companyId, active: true }, orderBy: [{ lastName: "asc" }, { firstName: "asc" }], take: 500, select: { id: true, firstName: true, lastName: true } }),
  ])
  const frozen = new Set(closed.map((p) => p.year * 12 + p.month))
  return {
    rows: advances.map((a) => ({ id: a.id, employee: `${a.employee.lastName} ${a.employee.firstName}`.trim(), year: a.year, month: a.month, amountCents: a.amountCents.toString(), note: a.note, status: a.status, createdAt: a.createdAt, locked: frozen.has(a.year * 12 + a.month) })),
    employees: employees.map((e) => ({ id: e.id, label: `${e.lastName} ${e.firstName}`.trim() })),
  }
}

// ───────────────────────────── réglages de l'export ─────────────────────────────

/** Enregistre les codes saisis (un champ vide efface le code). Éléments inconnus ignorés. */
export async function saveExportCodes(db: Db, ctx: PayrollDetailCtx, raw: Record<string, string>): Promise<PayrollDetailResult<{ set: number }>> {
  const wanted = new Map<PayrollElement, string | null>()
  for (const [element, value] of Object.entries(raw)) {
    if (!isPayrollElement(element)) continue
    const plan = planCode(value, PAYROLL_DETAIL_ERRORS.exportCode)
    if (!plan.ok) return plan
    wanted.set(element, plan.value)
  }
  return inTx(db, async (tx) => {
    for (const [element, exportCode] of wanted) {
      if (exportCode === null) await tx.payrollExportCode.deleteMany({ where: { companyId: ctx.companyId, element } })
      else await tx.payrollExportCode.upsert({ where: { companyId_element: { companyId: ctx.companyId, element } }, create: { companyId: ctx.companyId, element, exportCode, updatedById: ctx.userId }, update: { exportCode, updatedById: ctx.userId } })
    }
    await audit(tx, ctx, "UPDATED", "PayrollExport", ctx.companyId, "Codes de l'export de paie mis à jour.")
    return { set: [...wanted.values()].filter((v) => v !== null).length }
  })
}

/** Lot 23 : enregistre les règles de la convention collective (taux et plafond déjà contrôlés par `planHoursRules`). */
export async function saveHoursRules(db: Db, ctx: PayrollDetailCtx, rules: HoursRules): Promise<PayrollDetailResult<HoursRules>> {
  return inTx(db, async (tx) => {
    const data = { complementaryCap: rules.complementaryCap, complementaryRatePct: rules.complementaryRatePct, overtimeRatePct: rules.overtimeRatePct, nightStartMinute: rules.nightStartMinute, nightEndMinute: rules.nightEndMinute, holidayMask: rules.holidayMask, annualOvertimeQuotaHours: rules.annualOvertimeQuotaHours ?? null, updatedById: ctx.userId }
    await tx.hrHoursRules.upsert({ where: { companyId: ctx.companyId }, create: { companyId: ctx.companyId, ...data }, update: data })
    await audit(tx, ctx, "UPDATED", "PayrollExport", ctx.companyId, "Règles de la convention collective pour les heures mises à jour.")
    return rules
  })
}

/** Enregistre les matricules saisis (un champ vide efface le matricule). Salariés d'une autre société : refus global. */
export async function savePayrollNumbers(db: Db, ctx: PayrollDetailCtx, raw: Record<string, string>): Promise<PayrollDetailResult<{ set: number }>> {
  const wanted = new Map<string, string | null>()
  for (const [employeeId, value] of Object.entries(raw)) {
    const plan = planCode(value, PAYROLL_DETAIL_ERRORS.payrollNumber)
    if (!plan.ok) return plan
    wanted.set(employeeId, plan.value)
  }
  const values = [...wanted.values()].filter((v): v is string => v !== null)
  if (new Set(values).size !== values.length) return { ok: false, error: PAYROLL_DETAIL_ERRORS.duplicateNumber }
  return inTx(db, async (tx) => {
    const known = await tx.employee.findMany({ where: { companyId: ctx.companyId, id: { in: [...wanted.keys()] } }, select: { id: true } })
    if (known.length !== wanted.size) fail(PAYROLL_DETAIL_ERRORS.employee)
    // Effacer d'abord tout ce qui change : deux salariés peuvent ainsi échanger leurs matricules en un seul enregistrement.
    const current = new Map((await tx.employeePayrollNumber.findMany({ where: { companyId: ctx.companyId, employeeId: { in: [...wanted.keys()] } }, select: { employeeId: true, payrollNumber: true } })).map((n) => [n.employeeId, n.payrollNumber]))
    const changed = [...wanted].filter(([id, v]) => (current.get(id) ?? null) !== v)
    await tx.employeePayrollNumber.deleteMany({ where: { companyId: ctx.companyId, employeeId: { in: changed.map(([id]) => id) } } })
    for (const [employeeId, payrollNumber] of changed) if (payrollNumber !== null) await tx.employeePayrollNumber.create({ data: { employeeId, companyId: ctx.companyId, payrollNumber, updatedById: ctx.userId } })
    if (changed.length > 0) await audit(tx, ctx, "UPDATED", "PayrollExport", ctx.companyId, "Matricules de paie mis à jour.")
    return { set: values.length }
  })
}

export async function getExportSettings(db: Db, companyId: string): Promise<{ codes: Partial<Record<PayrollElement, string>>; numbers: Map<string, string>; employees: { id: string; label: string; payrollNumber: string }[] }> {
  const [codeRows, numberRows, employees] = await Promise.all([
    db.payrollExportCode.findMany({ where: { companyId }, select: { element: true, exportCode: true } }),
    db.employeePayrollNumber.findMany({ where: { companyId }, take: 5000, select: { employeeId: true, payrollNumber: true } }),
    db.employee.findMany({ where: { companyId, active: true }, orderBy: [{ lastName: "asc" }, { firstName: "asc" }], take: 500, select: { id: true, firstName: true, lastName: true } }),
  ])
  const codes: Partial<Record<PayrollElement, string>> = {}
  for (const c of codeRows) if (isPayrollElement(c.element)) codes[c.element] = c.exportCode
  const numbers = new Map(numberRows.map((n) => [n.employeeId, n.payrollNumber]))
  return { codes, numbers, employees: employees.map((e) => ({ id: e.id, label: `${e.lastName} ${e.firstName}`.trim(), payrollNumber: numbers.get(e.id) ?? "" })) }
}
export { PAYROLL_ELEMENTS }
