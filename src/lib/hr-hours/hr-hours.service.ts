/**
 * Heures RH, lot 1 : service (contrats, créneaux, lectures du planning et du rapport). Toute lecture et écriture est bornée
 * par `ctx.companyId` (session) ; chaque écriture est auditée (HistoryLog) dans sa transaction.
 * Non-chevauchement des contrats et des créneaux d'un même salarié : vérifié dans la transaction, sous un verrou
 * consultatif par salarié (deux saisies simultanées pour le même salarié passent l'une après l'autre).
 * Aucun calcul de salaire ni de cotisation.
 */
import { Prisma, type PrismaClient } from "@prisma/client"
import {
  HR_HOURS_ERRORS, addDays, buildHoursReport, contractsOverlap, formatDay, localParts, localToUtc, mondayOf, parseDay, planContract, planShift, safeTimeZone,
  shiftsOverlap, weeksOf, type ContractLike, type ContractType, type ReportRow,
} from "@/lib/hr-hours/hr-hours.core"

import { isHrAttendanceEnabled } from "@/lib/hr-hours/hr-attendance-feature-flag"
import { punchPairsForReport } from "@/lib/hr-hours/attendance.service"

type Db = PrismaClient
type Tx = Prisma.TransactionClient
export interface HrHoursCtx { companyId: string; userId: string }
export type HrHoursResult<T = undefined> = { ok: true; value: T } | { ok: false; error: string }

class HrHoursFailure extends Error {
  constructor(readonly userMessage: string) { super(userMessage); this.name = "HrHoursFailure" }
}
const fail = (m: string): never => { throw new HrHoursFailure(m) }
async function inTx<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<HrHoursResult<T>> {
  try {
    return { ok: true, value: await db.$transaction(fn) }
  } catch (e) {
    if (e instanceof HrHoursFailure) return { ok: false, error: e.userMessage }
    throw e
  }
}
/** Verrou consultatif de transaction, propre au salarié : sérialise les écritures de contrats et de créneaux le concernant. */
async function lockEmployee(tx: Tx, employeeId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`hr-hours:${employeeId}`}))`
}
async function audit(tx: Tx, ctx: HrHoursCtx, action: "CREATED" | "UPDATED" | "DELETED", entityType: "EmployeeContract" | "WorkShift", entityId: string, detail: string) {
  await tx.historyLog.create({ data: { companyId: ctx.companyId, actorId: ctx.userId, action, entityType, entityId, detail } })
}
async function activeEmployee(tx: Tx, ctx: HrHoursCtx, employeeId: string) {
  const e = await tx.employee.findFirst({ where: { id: employeeId, companyId: ctx.companyId, active: true }, select: { id: true, firstName: true, lastName: true } })
  return e ?? fail(HR_HOURS_ERRORS.employee)
}

export async function companyTimeZone(db: Db | Tx, companyId: string): Promise<string> {
  const s = await db.companySettings.findFirst({ where: { companyId }, select: { timezone: true } })
  return safeTimeZone(s?.timezone)
}

// ───────────────────────────── contrats ─────────────────────────────

export async function createContract(db: Db, ctx: HrHoursCtx, employeeId: string, input: Parameters<typeof planContract>[0]): Promise<HrHoursResult<{ id: string }>> {
  const plan = planContract(input)
  if (!plan.ok) return plan
  return inTx(db, async (tx) => {
    const employee = await activeEmployee(tx, ctx, employeeId)
    await lockEmployee(tx, employee.id)
    const existing = await tx.employeeContract.findMany({ where: { companyId: ctx.companyId, employeeId: employee.id }, select: { startDate: true, endDate: true } })
    if (existing.some((c) => contractsOverlap(c, plan.value))) fail(HR_HOURS_ERRORS.contractOverlap)
    const created = await tx.employeeContract.create({ data: { ...plan.value, companyId: ctx.companyId, employeeId: employee.id, createdById: ctx.userId }, select: { id: true } })
    await audit(tx, ctx, "CREATED", "EmployeeContract", created.id, `Contrat ${plan.value.type} de ${employee.firstName} ${employee.lastName} à partir du ${formatDay(plan.value.startDate)}`)
    return created
  })
}

/** Met (ou retire, si `endDate` est vide) la date de fin d'un contrat. */
export async function setContractEnd(db: Db, ctx: HrHoursCtx, contractId: string, endDate: string): Promise<HrHoursResult> {
  const end = endDate === "" ? null : parseDay(endDate)
  if (endDate !== "" && !end) return { ok: false, error: HR_HOURS_ERRORS.endDate }
  return inTx(db, async (tx) => {
    const found = await tx.employeeContract.findFirst({ where: { id: contractId, companyId: ctx.companyId }, select: { id: true, employeeId: true, type: true, startDate: true } })
    const c = found ?? fail(HR_HOURS_ERRORS.contract)
    if (end && end.getTime() < c.startDate.getTime()) fail(HR_HOURS_ERRORS.endDate)
    if (!end && (c.type === "CDD" || c.type === "INTERIM")) fail(HR_HOURS_ERRORS.cddEnd)
    await lockEmployee(tx, c.employeeId)
    const others = await tx.employeeContract.findMany({ where: { companyId: ctx.companyId, employeeId: c.employeeId, NOT: { id: c.id } }, select: { startDate: true, endDate: true } })
    if (others.some((o) => contractsOverlap(o, { startDate: c.startDate, endDate: end }))) fail(HR_HOURS_ERRORS.contractOverlap)
    await tx.employeeContract.updateMany({ where: { id: c.id, companyId: ctx.companyId }, data: { endDate: end } })
    await audit(tx, ctx, "UPDATED", "EmployeeContract", c.id, end ? `Fin de contrat fixée au ${formatDay(end)}` : "Date de fin retirée")
    return undefined
  })
}

export async function deleteContract(db: Db, ctx: HrHoursCtx, contractId: string): Promise<HrHoursResult> {
  return inTx(db, async (tx) => {
    const n = await tx.employeeContract.deleteMany({ where: { id: contractId, companyId: ctx.companyId } })
    if (n.count !== 1) fail(HR_HOURS_ERRORS.contract)
    await audit(tx, ctx, "DELETED", "EmployeeContract", contractId, "Contrat supprimé")
    return undefined
  })
}

export async function listContractsView(db: Db, companyId: string) {
  const [employees, contracts] = await Promise.all([
    db.employee.findMany({ where: { companyId, active: true }, orderBy: [{ lastName: "asc" }, { firstName: "asc" }], take: 500, select: { id: true, firstName: true, lastName: true, jobTitle: true } }),
    db.employeeContract.findMany({ where: { companyId }, orderBy: [{ startDate: "desc" }], take: 2000, select: { id: true, employeeId: true, type: true, startDate: true, endDate: true, weeklyMinutes: true, hourlyRateCents: true, monthlyBaseCents: true } }),
  ])
  return { employees, contracts: contracts as ContractLike[] }
}

// ───────────────────────────── créneaux ─────────────────────────────

export async function createShift(db: Db, ctx: HrHoursCtx, employeeId: string, input: Parameters<typeof planShift>[0]): Promise<HrHoursResult<{ id: string; monday: string }>> {
  const timeZone = await companyTimeZone(db, ctx.companyId)
  const plan = planShift(input, timeZone)
  if (!plan.ok) return plan
  const s = plan.value
  return inTx(db, async (tx) => {
    const employee = await activeEmployee(tx, ctx, employeeId)
    await lockEmployee(tx, employee.id)
    const absent = await tx.absence.count({ where: { companyId: ctx.companyId, employeeId: employee.id, status: "APPROVED", startDate: { lte: s.day }, endDate: { gte: s.day } } })
    if (absent > 0) fail(HR_HOURS_ERRORS.absent)
    const near = await tx.workShift.findMany({
      where: { companyId: ctx.companyId, employeeId: employee.id, startAt: { lt: s.endAt }, endAt: { gt: s.startAt } }, select: { startAt: true, endAt: true }, take: 5,
    })
    if (near.some((o) => shiftsOverlap(o, s))) fail(HR_HOURS_ERRORS.shiftOverlap)
    const created = await tx.workShift.create({
      data: { companyId: ctx.companyId, employeeId: employee.id, startAt: s.startAt, endAt: s.endAt, breakMinutes: s.breakMinutes, position: s.position, note: s.note, createdById: ctx.userId },
      select: { id: true },
    })
    await audit(tx, ctx, "CREATED", "WorkShift", created.id, `Créneau de ${employee.firstName} ${employee.lastName} le ${formatDay(s.day)} (${input.start}–${input.end})`)
    return { id: created.id, monday: formatDay(mondayOf(s.day)) }
  })
}

export async function deleteShift(db: Db, ctx: HrHoursCtx, shiftId: string): Promise<HrHoursResult> {
  return inTx(db, async (tx) => {
    const n = await tx.workShift.deleteMany({ where: { id: shiftId, companyId: ctx.companyId } })
    if (n.count !== 1) fail(HR_HOURS_ERRORS.shift)
    await audit(tx, ctx, "DELETED", "WorkShift", shiftId, "Créneau supprimé")
    return undefined
  })
}

/** Bornes UTC de la semaine locale qui commence le lundi civil `monday`. */
async function weekBounds(db: Db | Tx, companyId: string, monday: Date) {
  const timeZone = await companyTimeZone(db, companyId)
  return { timeZone, from: localToUtc(monday, 0, timeZone), to: localToUtc(addDays(monday, 7), 0, timeZone) }
}

/** Publie tous les créneaux en brouillon de la semaine : ils deviennent visibles comme définitifs. */
export async function publishWeek(db: Db, ctx: HrHoursCtx, mondayInput: string): Promise<HrHoursResult<{ count: number }>> {
  const monday = parseDay(mondayInput)
  if (!monday || mondayOf(monday).getTime() !== monday.getTime()) return { ok: false, error: HR_HOURS_ERRORS.week }
  return inTx(db, async (tx) => {
    const { from, to } = await weekBounds(tx, ctx.companyId, monday)
    const n = await tx.workShift.updateMany({ where: { companyId: ctx.companyId, status: "DRAFT", startAt: { gte: from, lt: to } }, data: { status: "PUBLISHED" } })
    if (n.count === 0) fail(HR_HOURS_ERRORS.nothingToPublish)
    await audit(tx, ctx, "UPDATED", "WorkShift", `semaine-${formatDay(monday)}`, `${n.count} créneau(x) publié(s) pour la semaine du ${formatDay(monday)}`)
    return { count: n.count }
  })
}

export interface WeekShift { id: string; employeeId: string; day: string; startMinute: number; endMinute: number; workMinutes: number; breakMinutes: number; position: string | null; note: string | null; status: "DRAFT" | "PUBLISHED"; toReplace: boolean }
/** Semaine de planning : salariés actifs, créneaux rangés par jour local, contrat en vigueur et absences validées. */
export async function getWeekView(db: Db, companyId: string, monday: Date) {
  const { timeZone, from, to } = await weekBounds(db, companyId, monday)
  const sunday = addDays(monday, 6)
  const [employees, shifts, contracts, absences] = await Promise.all([
    db.employee.findMany({ where: { companyId, active: true }, orderBy: [{ lastName: "asc" }, { firstName: "asc" }], take: 500, select: { id: true, firstName: true, lastName: true, jobTitle: true } }),
    db.workShift.findMany({ where: { companyId, startAt: { gte: from, lt: to } }, orderBy: [{ startAt: "asc" }], take: 5000, select: { id: true, employeeId: true, startAt: true, endAt: true, breakMinutes: true, position: true, note: true, status: true, toReplace: true } }),
    db.employeeContract.findMany({ where: { companyId, startDate: { lte: sunday }, OR: [{ endDate: null }, { endDate: { gte: monday } }] }, select: { id: true, employeeId: true, type: true, startDate: true, endDate: true, weeklyMinutes: true, hourlyRateCents: true, monthlyBaseCents: true } }),
    db.absence.findMany({ where: { companyId, status: "APPROVED", startDate: { lte: sunday }, endDate: { gte: monday } }, select: { employeeId: true, startDate: true, endDate: true } }),
  ])
  const weekShifts: WeekShift[] = shifts.map((s) => {
    const start = localParts(s.startAt, timeZone), end = localParts(s.endAt, timeZone)
    const length = Math.round((s.endAt.getTime() - s.startAt.getTime()) / 60_000)
    return { id: s.id, employeeId: s.employeeId, day: start.day, startMinute: start.minute, endMinute: end.minute, workMinutes: Math.max(0, length - s.breakMinutes), breakMinutes: s.breakMinutes, position: s.position, note: s.note, status: s.status, toReplace: s.toReplace }
  })
  const absentDays = new Set<string>()
  for (const a of absences) for (let d = a.startDate.getTime() < monday.getTime() ? monday : a.startDate; d.getTime() <= Math.min(a.endDate.getTime(), sunday.getTime()); d = addDays(d, 1)) absentDays.add(`${a.employeeId}|${formatDay(d)}`)
  return { timeZone, employees, shifts: weekShifts, contracts: contracts as ContractLike[], absentDays, draftCount: weekShifts.filter((s) => s.status === "DRAFT").length }
}

export const MY_SHIFTS_DAYS = 28
export interface MyShift { id: string; day: string; startMinute: number; endMinute: number; endsNextDay: boolean; workMinutes: number; breakMinutes: number; position: string | null; note: string | null; toReplace: boolean }
/**
 * Créneaux du salarié connecté : publiés seulement (jamais un brouillon), pas encore terminés, sur 28 jours. Lecture
 * bornée par la société et par la fiche du salarié, toutes deux tirées de la session par l'appelant.
 */
export async function listMyUpcomingShifts(db: Db, companyId: string, employeeId: string, now: Date): Promise<MyShift[]> {
  const timeZone = await companyTimeZone(db, companyId)
  const shifts = await db.workShift.findMany({
    where: { companyId, employeeId, status: "PUBLISHED", endAt: { gt: now }, startAt: { lt: new Date(now.getTime() + MY_SHIFTS_DAYS * 86_400_000) } },
    orderBy: [{ startAt: "asc" }], take: 200,
    select: { id: true, startAt: true, endAt: true, breakMinutes: true, position: true, note: true, toReplace: true },
  })
  return shifts.map((s) => {
    const start = localParts(s.startAt, timeZone), end = localParts(s.endAt, timeZone)
    const length = Math.round((s.endAt.getTime() - s.startAt.getTime()) / 60_000)
    return { id: s.id, day: start.day, startMinute: start.minute, endMinute: end.minute, endsNextDay: end.day !== start.day, workMinutes: Math.max(0, length - s.breakMinutes), breakMinutes: s.breakMinutes, position: s.position, note: s.note, toReplace: s.toReplace }
  })
}

// ───────────────────────────── rapport ─────────────────────────────

/** Rapport d'heures de [from, to] (jours civils inclus). Salariés actifs, plus ceux qui ont un créneau dans la période. */
export async function getHoursReport(db: Db, companyId: string, from: Date, to: Date): Promise<{ rows: ReportRow[]; mondays: string[]; timeZone: string }> {
  const timeZone = await companyTimeZone(db, companyId)
  const mondays = weeksOf(from, to)
  const wideFrom = localToUtc(mondays[0], 0, timeZone), wideTo = localToUtc(addDays(mondays[mondays.length - 1], 7), 0, timeZone)
  const [shifts, contracts, timeclocks] = await Promise.all([
    db.workShift.findMany({ where: { companyId, startAt: { gte: wideFrom, lt: wideTo } }, take: 20000, select: { id: true, employeeId: true, startAt: true, endAt: true, breakMinutes: true } }),
    db.employeeContract.findMany({ where: { companyId, startDate: { lte: to } }, take: 5000, select: { id: true, employeeId: true, type: true, startDate: true, endDate: true, weeklyMinutes: true, hourlyRateCents: true, monthlyBaseCents: true } }),
    db.timeclock.findMany({ where: { companyId, date: { gte: from, lte: to } }, take: 20000, select: { employeeId: true, date: true, checkInAt: true, checkOutAt: true } }),
  ])
  // Lot 3 : les jours couverts par des badgeages comptent leurs allers-retours (pauses exclues), pas le résumé du jour.
  const punched = isHrAttendanceEnabled() ? await punchPairsForReport(db, companyId, from, to) : null
  const pointed = punched ? [...timeclocks.filter((t) => !punched.coveredDays.has(`${t.employeeId}|${formatDay(t.date)}`)), ...punched.pairs] : timeclocks
  const withShift = [...new Set(shifts.map((s) => s.employeeId))]
  const employees = await db.employee.findMany({
    where: { companyId, OR: [{ active: true }, { id: { in: withShift } }] }, orderBy: [{ lastName: "asc" }, { firstName: "asc" }], take: 500,
    select: { id: true, firstName: true, lastName: true, jobTitle: true },
  })
  const rows = buildHoursReport({ employees, contracts: contracts as (ContractLike & { type: ContractType })[], shifts, timeclocks: pointed, from, to, timeZone })
  return { rows, mondays: mondays.map(formatDay), timeZone }
}
