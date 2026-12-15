/**
 * Heures RH, lot 1 : service (contrats, créneaux, lectures du planning et du rapport). Toute lecture et écriture est bornée
 * par `ctx.companyId` (session) ; chaque écriture est auditée (HistoryLog) dans sa transaction.
 * Non-chevauchement des contrats et des créneaux d'un même salarié : vérifié dans la transaction, sous un verrou
 * consultatif par salarié (deux saisies simultanées pour le même salarié passent l'une après l'autre).
 * Aucun calcul de salaire ni de cotisation.
 */
import { getHoursRules } from "@/lib/hr-hours/hours-rules.service"
import { annualQuotaMinutes, type HoursRules } from "@/lib/hr-hours/hours-rules.core"
import { Prisma, type PrismaClient } from "@prisma/client"
import { coversWholeDay, isPublicHoliday, isRetainedHoliday } from "@/lib/hr-hours/leave.core"
import {
  HR_HOURS_ERRORS, addDays, buildHoursReport, contractsOverlap, formatDay, localParts, localToUtc, longDay, mondayOf, parseDay, planContract, planShift, safeTimeZone,
  mandatoryRestMinutes, shiftsOverlap, weeksOf, yearToDateOvertime, type ContractLike, type ContractType, type ReportRow,
} from "@/lib/hr-hours/hr-hours.core"

import { isHrAttendanceEnabled } from "@/lib/hr-hours/hr-attendance-feature-flag"
import { compRestTakenMinutes } from "@/lib/hr-hours/mandatory-rest.core"
import { punchPairsForReport } from "@/lib/hr-hours/attendance.service"
import { releaseContractSignatures } from "@/lib/hr-hours/staff.service"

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

/** Lot 7 : corrige un contrat existant (type, dates, durée, taux). Mêmes contrôles qu'à la création, le contrat lui-même exclu du chevauchement. */
export async function updateContract(db: Db, ctx: HrHoursCtx, contractId: string, input: Parameters<typeof planContract>[0]): Promise<HrHoursResult<{ employeeId: string }>> {
  const plan = planContract(input)
  if (!plan.ok) return plan
  return inTx(db, async (tx) => {
    const found = await tx.employeeContract.findFirst({ where: { id: contractId, companyId: ctx.companyId }, select: { id: true, employeeId: true } })
    const c = found ?? fail(HR_HOURS_ERRORS.contract)
    await lockEmployee(tx, c.employeeId)
    const others = await tx.employeeContract.findMany({ where: { companyId: ctx.companyId, employeeId: c.employeeId, NOT: { id: c.id } }, select: { startDate: true, endDate: true } })
    if (others.some((o) => contractsOverlap(o, plan.value))) fail(HR_HOURS_ERRORS.contractOverlap)
    const n = await tx.employeeContract.updateMany({ where: { id: c.id, companyId: ctx.companyId }, data: plan.value })
    if (n.count !== 1) fail(HR_HOURS_ERRORS.contract)
    await audit(tx, ctx, "UPDATED", "EmployeeContract", c.id, `Contrat modifié : ${plan.value.type} à partir du ${formatDay(plan.value.startDate)}`)
    return { employeeId: c.employeeId }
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
    // Lot 10 : un contrat signé par le salarié ne se supprime pas ; ses demandes non signées partent avec lui.
    const refusal = await releaseContractSignatures(tx, ctx.companyId, contractId)
    if (refusal) fail(refusal)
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

/** Lot 55 : où tombe le créneau enregistré (jour et minute locaux, durée pause comprise), pour l'avertissement de disponibilité. */
export interface PlacedShift { shiftId: string; employeeId: string; day: string; startMinute: number; lengthMinutes: number; timeZone: string }
function placedOf(shiftId: string, employeeId: string, s: { startAt: Date; endAt: Date }, timeZone: string): PlacedShift {
  const p = localParts(s.startAt, timeZone)
  return { shiftId, employeeId, day: p.day, startMinute: p.minute, lengthMinutes: Math.round((s.endAt.getTime() - s.startAt.getTime()) / 60000), timeZone }
}

export async function createShift(db: Db, ctx: HrHoursCtx, employeeId: string, input: Parameters<typeof planShift>[0]): Promise<HrHoursResult<{ id: string; monday: string; placed: PlacedShift }>> {
  const timeZone = await companyTimeZone(db, ctx.companyId)
  const plan = planShift(input, timeZone)
  if (!plan.ok) return plan
  const s = plan.value
  return inTx(db, async (tx) => {
    const employee = await activeEmployee(tx, ctx, employeeId)
    await lockEmployee(tx, employee.id)
    const absent = await tx.absence.count({ where: { companyId: ctx.companyId, employeeId: employee.id, status: "APPROVED", startDate: { lte: s.day }, endDate: { gte: s.day }, NOT: [{ startDate: s.day, startsAfternoon: true }, { endDate: s.day, endsAtNoon: true }] } })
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
    return { id: created.id, monday: formatDay(mondayOf(s.day)), placed: placedOf(created.id, employee.id, s, timeZone) }
  })
}

export async function deleteShift(db: Db, ctx: HrHoursCtx, shiftId: string): Promise<HrHoursResult> {
  return inTx(db, async (tx) => {
    // Lot 8 : les propositions de remplacement du créneau partent avec lui.
    await tx.shiftOffer.deleteMany({ where: { shiftId, companyId: ctx.companyId } })
    const n = await tx.workShift.deleteMany({ where: { id: shiftId, companyId: ctx.companyId } })
    if (n.count !== 1) fail(HR_HOURS_ERRORS.shift)
    await audit(tx, ctx, "DELETED", "WorkShift", shiftId, "Créneau supprimé")
    return undefined
  })
}

/** Message au salarié (cloche de l'application). Type existant réutilisé : aucune valeur d'énumération ajoutée. */
async function notifyEmployees(tx: Tx, companyId: string, employeeIds: readonly string[], title: string, message: (employeeId: string) => string) {
  if (employeeIds.length === 0) return 0
  const people = await tx.employee.findMany({ where: { companyId, id: { in: [...employeeIds] }, active: true }, select: { id: true, userId: true }, take: 500 })
  const data = people.filter((p) => !!p.userId).map((p) => ({ userId: p.userId as string, companyId, type: "ASSIGNMENT_CREATED" as const, title, message: message(p.id), link: "/planning/moi" }))
  if (data.length > 0) await tx.notification.createMany({ data })
  return data.length
}

/** Lot 7 : modifie un créneau (jour, heures, pause, poste, remarque). Le statut est conservé ; un créneau déjà publié
 * prévient le salarié. Refusé si la présence du jour (ancien ou nouveau) est déjà validée. */
export async function updateShift(db: Db, ctx: HrHoursCtx, shiftId: string, input: Parameters<typeof planShift>[0]): Promise<HrHoursResult<{ monday: string; placed: PlacedShift }>> {
  const timeZone = await companyTimeZone(db, ctx.companyId)
  const plan = planShift(input, timeZone)
  if (!plan.ok) return plan
  const s = plan.value
  return inTx(db, async (tx) => {
    const found = await tx.workShift.findFirst({ where: { id: shiftId, companyId: ctx.companyId }, select: { id: true, employeeId: true, startAt: true, status: true } })
    const shift = found ?? fail(HR_HOURS_ERRORS.shift)
    await lockEmployee(tx, shift.employeeId)
    const oldDay = parseDay(localParts(shift.startAt, timeZone).day) as Date
    const frozen = await tx.attendanceDay.count({ where: { companyId: ctx.companyId, employeeId: shift.employeeId, day: { in: [oldDay, s.day] } } })
    if (frozen > 0) fail(HR_HOURS_ERRORS.dayValidated)
    const absent = await tx.absence.count({ where: { companyId: ctx.companyId, employeeId: shift.employeeId, status: "APPROVED", startDate: { lte: s.day }, endDate: { gte: s.day }, NOT: [{ startDate: s.day, startsAfternoon: true }, { endDate: s.day, endsAtNoon: true }] } })
    if (absent > 0) fail(HR_HOURS_ERRORS.absent)
    const near = await tx.workShift.findMany({
      where: { companyId: ctx.companyId, employeeId: shift.employeeId, NOT: { id: shift.id }, startAt: { lt: s.endAt }, endAt: { gt: s.startAt } }, select: { startAt: true, endAt: true }, take: 5,
    })
    if (near.some((o) => shiftsOverlap(o, s))) fail(HR_HOURS_ERRORS.shiftOverlap)
    const n = await tx.workShift.updateMany({ where: { id: shift.id, companyId: ctx.companyId }, data: { startAt: s.startAt, endAt: s.endAt, breakMinutes: s.breakMinutes, position: s.position, note: s.note } })
    if (n.count !== 1) fail(HR_HOURS_ERRORS.shift)
    // Lot 8 : le créneau n'est plus celui qui a été proposé ; les propositions sans réponse sont retirées.
    await tx.shiftOffer.updateMany({ where: { shiftId: shift.id, companyId: ctx.companyId, status: "PENDING" }, data: { status: "CANCELLED", respondedAt: new Date() } })
    await audit(tx, ctx, "UPDATED", "WorkShift", shift.id, `Créneau modifié : ${formatDay(s.day)} (${input.start}–${input.end})`)
    if (shift.status === "PUBLISHED") await notifyEmployees(tx, ctx.companyId, [shift.employeeId], "Un de vos horaires a changé", () => `Nouveau créneau le ${longDay(s.day)}, de ${input.start} à ${input.end}.`)
    return { monday: formatDay(mondayOf(s.day)), placed: placedOf(shift.id, shift.employeeId, s, timeZone) }
  })
}

/** Lot 7 : recopie les créneaux d'une semaine sur une autre, en brouillon, aux mêmes jours et heures locales.
 * Sont laissés de côté : salarié inactif, absence validée ce jour-là, créneau qui en chevauche un autre à l'arrivée. */
export async function copyWeek(db: Db, ctx: HrHoursCtx, fromInput: string, toInput: string, opts: { departmentId?: string | null } = {}): Promise<HrHoursResult<{ created: number; skipped: number; monday: string }>> {
  const fromDay = parseDay(fromInput), toDay = parseDay(toInput)
  if (!fromDay || !toDay || mondayOf(fromDay).getTime() !== fromDay.getTime()) return { ok: false, error: HR_HOURS_ERRORS.week }
  const target = mondayOf(toDay)
  if (target.getTime() === fromDay.getTime()) return { ok: false, error: HR_HOURS_ERRORS.sameWeek }
  const shiftDays = Math.round((target.getTime() - fromDay.getTime()) / 86_400_000)
  return inTx(db, async (tx) => {
    const src = await weekBounds(tx, ctx.companyId, fromDay)
    const source = await tx.workShift.findMany({ where: { companyId: ctx.companyId, startAt: { gte: src.from, lt: src.to }, ...inDepartment(ctx.companyId, opts.departmentId) }, orderBy: [{ startAt: "asc" }, { id: "asc" }], take: 2000, select: { employeeId: true, startAt: true, endAt: true, breakMinutes: true, position: true, note: true } })
    if (source.length === 0) fail(HR_HOURS_ERRORS.nothingToCopy)
    const ids = [...new Set(source.map((x) => x.employeeId))].sort()
    for (const id of ids) await lockEmployee(tx, id)
    const dst = await weekBounds(tx, ctx.companyId, target)
    const lastDay = addDays(target, 7)
    const [active, absences, existing] = await Promise.all([
      tx.employee.findMany({ where: { companyId: ctx.companyId, id: { in: ids }, active: true }, select: { id: true } }),
      tx.absence.findMany({ where: { companyId: ctx.companyId, employeeId: { in: ids }, status: "APPROVED", startDate: { lte: lastDay }, endDate: { gte: target } }, take: 5000, select: { employeeId: true, startDate: true, endDate: true, startsAfternoon: true, endsAtNoon: true } }),
      tx.workShift.findMany({ where: { companyId: ctx.companyId, employeeId: { in: ids }, startAt: { lt: new Date(dst.to.getTime() + 86_400_000) }, endAt: { gt: dst.from } }, take: 5000, select: { employeeId: true, startAt: true, endAt: true } }),
    ])
    const activeIds = new Set(active.map((e) => e.id))
    const taken = existing.map((x) => ({ ...x }))
    const data: { companyId: string; employeeId: string; startAt: Date; endAt: Date; breakMinutes: number; position: string | null; note: string | null; createdById: string }[] = []
    for (const x of source) {
      const a = localParts(x.startAt, src.timeZone), b = localParts(x.endAt, src.timeZone)
      const day = addDays(parseDay(a.day) as Date, shiftDays)
      const startAt = localToUtc(day, a.minute, src.timeZone), endAt = localToUtc(addDays(parseDay(b.day) as Date, shiftDays), b.minute, src.timeZone)
      if (!activeIds.has(x.employeeId) || endAt.getTime() <= startAt.getTime()) continue
      if (absences.some((ab) => ab.employeeId === x.employeeId && coversWholeDay(ab, day))) continue
      if (taken.some((o) => o.employeeId === x.employeeId && shiftsOverlap(o, { startAt, endAt }))) continue
      taken.push({ employeeId: x.employeeId, startAt, endAt })
      data.push({ companyId: ctx.companyId, employeeId: x.employeeId, startAt, endAt, breakMinutes: x.breakMinutes, position: x.position, note: x.note, createdById: ctx.userId })
    }
    if (data.length === 0) fail(HR_HOURS_ERRORS.nothingCopied)
    await tx.workShift.createMany({ data })
    await audit(tx, ctx, "CREATED", "WorkShift", `copie-${formatDay(fromDay)}-${formatDay(target)}`, `${data.length} créneau(x) copié(s) de la semaine du ${formatDay(fromDay)} vers celle du ${formatDay(target)}`)
    return { created: data.length, skipped: source.length - data.length, monday: formatDay(target) }
  })
}

/** Lot 13 : restreint des créneaux à ceux des salariés d'un service DE LA SOCIÉTÉ (un service d'ailleurs ne trouve rien). */
const inDepartment = (companyId: string, departmentId?: string | null) => departmentId ? { employee: { departmentLink: { departmentId, companyId } } } : {}

/** Bornes UTC de la semaine locale qui commence le lundi civil `monday`. */
async function weekBounds(db: Db | Tx, companyId: string, monday: Date) {
  const timeZone = await companyTimeZone(db, companyId)
  return { timeZone, from: localToUtc(monday, 0, timeZone), to: localToUtc(addDays(monday, 7), 0, timeZone) }
}

/** Publie les créneaux en brouillon de la semaine (lot 13 : ceux du service choisi seulement, s'il y en a un). */
export async function publishWeek(db: Db, ctx: HrHoursCtx, mondayInput: string, opts: { departmentId?: string | null } = {}): Promise<HrHoursResult<{ count: number; notified: number }>> {
  const monday = parseDay(mondayInput)
  if (!monday || mondayOf(monday).getTime() !== monday.getTime()) return { ok: false, error: HR_HOURS_ERRORS.week }
  return inTx(db, async (tx) => {
    const { from, to } = await weekBounds(tx, ctx.companyId, monday)
    const where = { companyId: ctx.companyId, status: "DRAFT" as const, startAt: { gte: from, lt: to }, ...inDepartment(ctx.companyId, opts.departmentId) }
    const drafts = await tx.workShift.findMany({ where, select: { employeeId: true }, take: 5000 })
    const n = await tx.workShift.updateMany({ where, data: { status: "PUBLISHED" } })
    if (n.count === 0) fail(HR_HOURS_ERRORS.nothingToPublish)
    await audit(tx, ctx, "UPDATED", "WorkShift", `semaine-${formatDay(monday)}`, `${n.count} créneau(x) publié(s) pour la semaine du ${formatDay(monday)}`)
    // Lot 7 : chaque salarié concerné est prévenu (un message par personne, pas par créneau).
    const per = new Map<string, number>()
    for (const d of drafts) per.set(d.employeeId, (per.get(d.employeeId) ?? 0) + 1)
    const notified = await notifyEmployees(tx, ctx.companyId, [...per.keys()], "Vos horaires sont publiés", (id) => { const k = per.get(id) ?? 0; return `Semaine du ${longDay(monday)} : ${k} créneau${k > 1 ? "x" : ""} à consulter dans « Mon planning ».` })
    return { count: n.count, notified }
  })
}

export interface WeekShift { id: string; employeeId: string; day: string; startMinute: number; endMinute: number; workMinutes: number; breakMinutes: number; position: string | null; note: string | null; status: "DRAFT" | "PUBLISHED"; toReplace: boolean; startMs: number; endMs: number }
/** Semaine de planning : salariés actifs, créneaux rangés par jour local, contrat en vigueur et absences validées. */
export async function getWeekView(db: Db, companyId: string, monday: Date, opts: { departmentId?: string | null } = {}) {
  const { timeZone, from, to } = await weekBounds(db, companyId, monday)
  const sunday = addDays(monday, 6)
  const [employees, shifts, contracts, absences] = await Promise.all([
    // Lot 12 : filtre par service (le service est cherché avec la société : celui d'une autre société ne montre personne).
    db.employee.findMany({ where: { companyId, active: true, ...(opts.departmentId ? { departmentLink: { departmentId: opts.departmentId, companyId } } : {}) }, orderBy: [{ lastName: "asc" }, { firstName: "asc" }], take: 500, select: { id: true, firstName: true, lastName: true, jobTitle: true } }),
    db.workShift.findMany({ where: { companyId, startAt: { gte: from, lt: to }, ...(opts.departmentId ? { employee: { departmentLink: { departmentId: opts.departmentId, companyId } } } : {}) }, orderBy: [{ startAt: "asc" }], take: 5000, select: { id: true, employeeId: true, startAt: true, endAt: true, breakMinutes: true, position: true, note: true, status: true, toReplace: true } }),
    db.employeeContract.findMany({ where: { companyId, startDate: { lte: sunday }, OR: [{ endDate: null }, { endDate: { gte: monday } }] }, select: { id: true, employeeId: true, type: true, startDate: true, endDate: true, weeklyMinutes: true, hourlyRateCents: true, monthlyBaseCents: true } }),
    db.absence.findMany({ where: { companyId, status: "APPROVED", startDate: { lte: sunday }, endDate: { gte: monday } }, select: { employeeId: true, startDate: true, endDate: true, startsAfternoon: true, endsAtNoon: true } }),
  ])
  const weekShifts: WeekShift[] = shifts.map((s) => {
    const start = localParts(s.startAt, timeZone), end = localParts(s.endAt, timeZone)
    const length = Math.round((s.endAt.getTime() - s.startAt.getTime()) / 60_000)
    return { id: s.id, employeeId: s.employeeId, day: start.day, startMinute: start.minute, endMinute: end.minute, workMinutes: Math.max(0, length - s.breakMinutes), breakMinutes: s.breakMinutes, position: s.position, note: s.note, status: s.status, toReplace: s.toReplace, startMs: s.startAt.getTime(), endMs: s.endAt.getTime() }
  })
  const absentDays = new Set<string>(), halfAbsentDays = new Set<string>()
  for (const a of absences) for (let d = a.startDate.getTime() < monday.getTime() ? monday : a.startDate; d.getTime() <= Math.min(a.endDate.getTime(), sunday.getTime()); d = addDays(d, 1)) (coversWholeDay(a, d) ? absentDays : halfAbsentDays).add(`${a.employeeId}|${formatDay(d)}`)
  return { timeZone, from, to, employees, shifts: weekShifts, contracts: contracts as ContractLike[], absentDays, halfAbsentDays, draftCount: weekShifts.filter((s) => s.status === "DRAFT").length }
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

/**
 * Lot 52 — heures supplémentaires prévues depuis le 1er janvier jusqu'au dimanche `sunday` (semaine affichée comprise),
 * pour les salariés donnés ; même calcul que le rapport (lot 46). Sert au repère « Contingent annuel dépassé ».
 */
export async function yearOvertimeThroughWeek(db: Db, companyId: string, employeeIds: readonly string[], sunday: Date, timeZone: string): Promise<Map<string, number>> {
  if (employeeIds.length === 0) return new Map()
  const yearMondays = weeksOf(parseDay(`${sunday.getUTCFullYear()}-01-01`) as Date, sunday)
  const [shifts, contracts] = await Promise.all([
    db.workShift.findMany({
      where: { companyId, employeeId: { in: [...employeeIds] }, startAt: { gte: localToUtc(yearMondays[0], 0, timeZone), lt: localToUtc(addDays(sunday, 1), 0, timeZone) } },
      take: 100000, select: { id: true, employeeId: true, startAt: true, endAt: true, breakMinutes: true },
    }),
    db.employeeContract.findMany({ where: { companyId, employeeId: { in: [...employeeIds] }, startDate: { lte: sunday } }, take: 5000, select: { id: true, employeeId: true, type: true, startDate: true, endDate: true, weeklyMinutes: true, hourlyRateCents: true, monthlyBaseCents: true } }),
  ])
  return yearToDateOvertime({ employeeIds, contracts: contracts as ContractLike[], shifts, to: sunday, timeZone })
}

// ───────────────────────────── rapport ─────────────────────────────

/** Rapport d'heures de [from, to] (jours civils inclus). Salariés actifs, plus ceux qui ont un créneau dans la période. */
/** `departmentId` (lot 11) : ne garde que les salariés rangés dans ce service ; un identifiant inconnu ne renvoie personne. */
export async function getHoursReport(db: Db, companyId: string, from: Date, to: Date, opts: { departmentId?: string | null } = {}): Promise<{ rows: ReportRow[]; mondays: string[]; timeZone: string; rules: HoursRules }> {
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
    where: { companyId, OR: [{ active: true }, { id: { in: withShift } }], ...(opts.departmentId ? { departmentLink: { departmentId: opts.departmentId, companyId } } : {}) },
    orderBy: [{ lastName: "asc" }, { firstName: "asc" }], take: 500,
    select: { id: true, firstName: true, lastName: true, jobTitle: true },
  })
  // Lot 23 : règles de la convention collective (plafond et taux des complémentaires) ; absentes : règle légale.
  const rules = await getHoursRules(db, companyId)
  const rows = buildHoursReport({ employees, contracts: contracts as (ContractLike & { type: ContractType })[], shifts, timeclocks: pointed, from, to, timeZone, isHoliday: (day) => { const d = parseDay(day); return d !== null && isRetainedHoliday(d, rules) }, rules })
  // Lot 46 : heures supplémentaires depuis le 1er janvier (contingent annuel), sur les créneaux des salariés du rapport.
  const yearMondays = weeksOf(parseDay(`${to.getUTCFullYear()}-01-01`) as Date, to)
  const ids = rows.map((r) => r.employee.id)
  if (ids.length > 0) {
    const yearShifts = await db.workShift.findMany({
      where: { companyId, employeeId: { in: ids }, startAt: { gte: localToUtc(yearMondays[0], 0, timeZone), lt: wideTo } },
      take: 100000, select: { id: true, employeeId: true, startAt: true, endAt: true, breakMinutes: true },
    })
    const year = yearToDateOvertime({ employeeIds: ids, contracts: contracts as ContractLike[], shifts: yearShifts, to, timeZone })
    // Lot 48 : contrepartie obligatoire en repos au-delà du contingent, selon l'effectif (salariés actifs de la société).
    const headcount = await db.employee.count({ where: { companyId, active: true } })
    for (const r of rows) {
      r.yearOvertimeMinutes = year.get(r.employee.id) ?? 0
      r.mandatoryRestMinutes = mandatoryRestMinutes(r.yearOvertimeMinutes, headcount, annualQuotaMinutes(rules))
    }
    // Lot 50 : repos compensateurs validés pris dans l'année, déduits du repos dû à l'affichage.
    const owing = rows.filter((r) => (r.mandatoryRestMinutes ?? 0) > 0).map((r) => r.employee.id)
    if (owing.length > 0) {
      const rests = await db.absence.findMany({
        where: { companyId, employeeId: { in: owing }, type: "COMP_REST", status: "APPROVED", startDate: { lte: to }, endDate: { gte: parseDay(`${to.getUTCFullYear()}-01-01`) as Date } },
        take: 5000, select: { employeeId: true, startDate: true, endDate: true, startsAfternoon: true, endsAtNoon: true },
      })
      const taken = compRestTakenMinutes(rests, contracts, to)
      for (const id of owing) { const r = rows.find((x) => x.employee.id === id); if (r) r.restTakenMinutes = taken.get(id) ?? 0 }
    }
  }
  return { rows, mondays: mondays.map(formatDay), timeZone, rules }
}
