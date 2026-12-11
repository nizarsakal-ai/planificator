/**
 * Heures RH, lot 2 : service des congés (règles par type, ajustements manuels, lecture des soldes). Toute lecture et
 * écriture est bornée par `companyId` (session) ; chaque écriture est auditée (HistoryLog) dans sa transaction.
 * Les soldes ne sont jamais stockés : recalculés à chaque lecture depuis la règle, les contrats, les absences et les
 * ajustements. Un ajustement ne se modifie ni ne se supprime : on le corrige par un ajustement inverse.
 */
import { Prisma, type PrismaClient } from "@prisma/client"
import { addDays, formatDay } from "@/lib/hr-hours/hr-hours.core"
import { isHrLeaveEnabled } from "@/lib/hr-hours/hr-leave-feature-flag"
import {
  LEAVE_ERRORS, LEAVE_KINDS, LEAVE_KIND_LABEL, computeBalance, defaultPolicy, fmtDays, periodOf, planAdjustment, planPolicy,
  type LeaveBalance, type LeaveKind, type LeavePolicyValues,
} from "@/lib/hr-hours/leave.core"

type Db = PrismaClient
type Tx = Prisma.TransactionClient
export interface LeaveCtx { companyId: string; userId: string }
export type LeaveResult<T = undefined> = { ok: true; value: T } | { ok: false; error: string }
export type PolicyView = LeavePolicyValues & { saved: boolean }

/** Les trois règles de la société ; celles qui n'ont jamais été enregistrées prennent la valeur par défaut. */
export async function getPolicies(db: Db | Tx, companyId: string): Promise<PolicyView[]> {
  const rows = await db.leavePolicy.findMany({ where: { companyId } })
  return LEAVE_KINDS.map((kind) => {
    const r = rows.find((x) => x.kind === kind)
    return r
      ? { kind, enabled: r.enabled, countingMethod: r.countingMethod, accrualPerMonthX100: r.accrualPerMonthX100, annualAllowanceX100: r.annualAllowanceX100, annualCapX100: r.annualCapX100, periodStartMonth: r.periodStartMonth, allowAnticipated: r.allowAnticipated, carryOverCapX100: r.carryOverCapX100, saved: true }
      : { ...defaultPolicy(kind), saved: false }
  })
}

export async function savePolicy(db: Db, ctx: LeaveCtx, input: Parameters<typeof planPolicy>[0]): Promise<LeaveResult> {
  const plan = planPolicy(input)
  if (!plan.ok) return plan
  const { kind, ...values } = plan.value
  await db.$transaction(async (tx) => {
    const saved = await tx.leavePolicy.upsert({
      where: { companyId_kind: { companyId: ctx.companyId, kind } },
      create: { ...values, kind, companyId: ctx.companyId, updatedById: ctx.userId },
      update: { ...values, updatedById: ctx.userId },
      select: { id: true },
    })
    await tx.historyLog.create({ data: { companyId: ctx.companyId, actorId: ctx.userId, action: "UPDATED", entityType: "LeavePolicy", entityId: saved.id, detail: `Règle de congés « ${LEAVE_KIND_LABEL[kind]} » ${values.enabled ? "active" : "désactivée"}`, newValue: values } })
  })
  return { ok: true, value: undefined }
}

export async function addAdjustment(db: Db, ctx: LeaveCtx, employeeId: string, input: Parameters<typeof planAdjustment>[0]): Promise<LeaveResult<{ id: string }>> {
  const plan = planAdjustment(input)
  if (!plan.ok) return plan
  return db.$transaction(async (tx): Promise<LeaveResult<{ id: string }>> => {
    const employee = await tx.employee.findFirst({ where: { id: employeeId, companyId: ctx.companyId }, select: { id: true, firstName: true, lastName: true } })
    if (!employee) return { ok: false, error: LEAVE_ERRORS.employee }
    const created = await tx.leaveAdjustment.create({ data: { ...plan.value, companyId: ctx.companyId, employeeId: employee.id, createdById: ctx.userId }, select: { id: true } })
    await tx.historyLog.create({ data: { companyId: ctx.companyId, actorId: ctx.userId, action: "CREATED", entityType: "LeaveAdjustment", entityId: created.id, detail: `Ajustement ${LEAVE_KIND_LABEL[plan.value.kind]} de ${fmtDays(plan.value.daysX100)} pour ${employee.firstName} ${employee.lastName} au ${formatDay(plan.value.effectiveDate)}` } })
    return { ok: true, value: created }
  })
}

/** Fenêtre de lecture qui couvre la période en cours et les deux précédentes de toutes les règles (la plus ancienne sert au report). */
function readWindow(policies: readonly LeavePolicyValues[], today: Date) {
  let from = today, to = today
  for (const p of policies) {
    const period = periodOf(today, p.periodStartMonth), previous = periodOf(addDays(period.start, -1), p.periodStartMonth)
    const older = periodOf(addDays(previous.start, -1), p.periodStartMonth)
    if (older.start.getTime() < from.getTime()) from = older.start
    if (period.end.getTime() > to.getTime()) to = period.end
  }
  return { from, to }
}

export interface EmployeeBalances { employeeId: string; hasContract: boolean; balances: LeaveBalance[] }
async function balancesFor(db: Db | Tx, companyId: string, employeeIds: readonly string[], policies: readonly LeavePolicyValues[], today: Date): Promise<EmployeeBalances[]> {
  const enabled = policies.filter((p) => p.enabled)
  if (employeeIds.length === 0) return []
  const { from, to } = readWindow(policies, today)
  const ids = [...employeeIds]
  const [contracts, absences, adjustments] = await Promise.all([
    db.employeeContract.findMany({ where: { companyId, employeeId: { in: ids } }, select: { employeeId: true, startDate: true, endDate: true } }),
    db.absence.findMany({ where: { companyId, employeeId: { in: ids }, type: { in: [...LEAVE_KINDS] }, status: { in: ["APPROVED", "PENDING"] }, startDate: { lte: to }, endDate: { gte: from } }, select: { employeeId: true, type: true, startDate: true, endDate: true, status: true, startsAfternoon: true, endsAtNoon: true } }),
    db.leaveAdjustment.findMany({ where: { companyId, employeeId: { in: ids }, effectiveDate: { gte: from, lte: to } }, select: { employeeId: true, kind: true, daysX100: true, effectiveDate: true } }),
  ])
  return ids.map((employeeId) => {
    const mine = contracts.filter((c) => c.employeeId === employeeId)
    return {
      employeeId,
      hasContract: mine.length > 0,
      balances: enabled.map((policy) => computeBalance({
        policy, contracts: mine, today,
        absences: absences.filter((a) => a.employeeId === employeeId && a.type === policy.kind),
        adjustments: adjustments.filter((a) => a.employeeId === employeeId && a.kind === policy.kind),
      })),
    }
  })
}

/** Écran des soldes : salariés actifs, règles, soldes par salarié et derniers ajustements. */
export async function getBalancesView(db: Db, companyId: string, today: Date) {
  const [employees, policies, adjustments] = await Promise.all([
    db.employee.findMany({ where: { companyId, active: true }, orderBy: [{ lastName: "asc" }, { firstName: "asc" }], select: { id: true, firstName: true, lastName: true, jobTitle: true } }),
    getPolicies(db, companyId),
    db.leaveAdjustment.findMany({ where: { companyId }, orderBy: { createdAt: "desc" }, take: 30, select: { id: true, employeeId: true, kind: true, daysX100: true, effectiveDate: true, reason: true, createdAt: true, employee: { select: { firstName: true, lastName: true } } } }),
  ])
  const rows = await balancesFor(db, companyId, employees.map((e) => e.id), policies, today)
  return { employees, policies, enabledKinds: policies.filter((p) => p.enabled).map((p) => p.kind as LeaveKind), rows, adjustments }
}

/** Soldes d'un seul salarié (page « Mes absences »). Liste vide si aucun type n'est actif. */
export async function getEmployeeBalances(db: Db, companyId: string, employeeId: string, today: Date): Promise<LeaveBalance[]> {
  const policies = await getPolicies(db, companyId)
  const [row] = await balancesFor(db, companyId, [employeeId], policies, today)
  return row ? row.balances : []
}

export type ExtraAbsenceType = "RTT" | "COMP_REST"
/** Types d'absence du lot 2 proposés à la saisie : aucun si le lot est éteint, sinon ceux dont la règle est active. */
export async function openExtraAbsenceTypes(db: Db, companyId: string): Promise<ExtraAbsenceType[]> {
  if (!isHrLeaveEnabled()) return []
  const rows = await db.leavePolicy.findMany({ where: { companyId, enabled: true, kind: { in: ["RTT", "COMP_REST"] } }, select: { kind: true } })
  return rows.map((r) => r.kind as ExtraAbsenceType)
}
