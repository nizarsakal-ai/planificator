/**
 * Heures RH, lot 5 : service du confort — disponibilités déclarées, créneaux à remplacer, échéances et rappels, import des
 * salariés. Toute lecture et écriture est bornée par la société du contexte (session) ; chaque écriture est auditée
 * (HistoryLog) dans sa transaction, sans nom ni donnée personnelle dans le journal.
 * Les rappels sont internes (notification aux administrateurs de la société). Lot 11 : un courrier peut les doubler, si
 * l'appelant fournit de quoi l'envoyer (drapeau HR_DEADLINE_EMAIL_ENABLED, éteint par défaut).
 */
import { companyNotificationAddress } from "@/lib/notifications/notification-address"
import { Prisma, type PrismaClient } from "@prisma/client"
import { attachEmployee } from "@/lib/actions/employee-membership.core"
import { addDays, contractAt, contractsOverlap, planContract, formatDay, localParts, longDay, localToUtc, mondayOf, parseDay, shiftWorkMinutes, shiftsOverlap, type ContractLike } from "@/lib/hr-hours/hr-hours.core"
import { companyTimeZone } from "@/lib/hr-hours/hr-hours.service"
import { coversWholeDay } from "@/lib/hr-hours/leave.core"
import {
  COMFORT_ERRORS, LINKABLE_DOCUMENT_STATUSES, MAX_SLOTS_PER_EMPLOYEE, dueThreshold, planAvailability, planDeadline, planImportTeams, rankReplacements, remainingDays, reminderTexts, slotsOverlap, teamKey, weekdayOf,
  type ImportRow, type ReplacementCandidate, type Slot, type Suggestion,
} from "@/lib/hr-hours/comfort.core"

type Db = PrismaClient
type Tx = Prisma.TransactionClient
export interface ComfortCtx { companyId: string; userId: string }
export type ComfortResult<T = undefined> = { ok: true; value: T } | { ok: false; error: string }

class ComfortFailure extends Error {
  constructor(readonly userMessage: string) { super(userMessage); this.name = "ComfortFailure" }
}
const fail = (m: string): never => { throw new ComfortFailure(m) }
async function inTx<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<ComfortResult<T>> {
  try {
    return { ok: true, value: await db.$transaction(fn) }
  } catch (e) {
    if (e instanceof ComfortFailure) return { ok: false, error: e.userMessage }
    throw e
  }
}
/** Même verrou que les contrats et les créneaux du lot 1 : les écritures concernant un salarié passent une à une. */
async function lockEmployee(tx: Tx, employeeId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`hr-hours:${employeeId}`}))`
}
type Entity = "EmployeeAvailability" | "WorkShift" | "EmployeeDeadline" | "Employee" | "ShiftOffer" | "EmployeeContract" | "Team"
async function audit(tx: Tx, ctx: ComfortCtx, action: "CREATED" | "UPDATED" | "DELETED", entityType: Entity, entityId: string, detail: string) {
  await tx.historyLog.create({ data: { companyId: ctx.companyId, actorId: ctx.userId, action, entityType, entityId, detail } })
}
async function activeEmployee(tx: Tx, companyId: string, employeeId: string) {
  const e = await tx.employee.findFirst({ where: { id: employeeId, companyId, active: true }, select: { id: true } })
  return e ?? fail(COMFORT_ERRORS.employee)
}
const activeEmployees = (db: Db | Tx, companyId: string) =>
  db.employee.findMany({ where: { companyId, active: true }, orderBy: [{ lastName: "asc" }, { firstName: "asc" }], take: 500, select: { id: true, firstName: true, lastName: true, jobTitle: true } })

// ───────────────────────────── disponibilités ─────────────────────────────

/** Ajoute une plage hebdomadaire au salarié (par un responsable, ou par le salarié pour lui-même : l'appelant fixe `employeeId`). */
export async function addAvailability(db: Db, ctx: ComfortCtx, employeeId: string, input: Parameters<typeof planAvailability>[0]): Promise<ComfortResult<{ id: string }>> {
  const plan = planAvailability(input)
  if (!plan.ok) return plan
  return inTx(db, async (tx) => {
    const employee = await activeEmployee(tx, ctx.companyId, employeeId)
    await lockEmployee(tx, employee.id)
    const existing = await tx.employeeAvailability.findMany({ where: { companyId: ctx.companyId, employeeId: employee.id }, select: { weekday: true, startMinute: true, endMinute: true }, take: MAX_SLOTS_PER_EMPLOYEE + 1 })
    if (existing.length >= MAX_SLOTS_PER_EMPLOYEE) fail(COMFORT_ERRORS.tooMany)
    if (existing.some((s) => slotsOverlap(s, plan.value))) fail(COMFORT_ERRORS.overlap)
    const created = await tx.employeeAvailability.create({ data: { ...plan.value, companyId: ctx.companyId, employeeId: employee.id, updatedById: ctx.userId }, select: { id: true } })
    await audit(tx, ctx, "CREATED", "EmployeeAvailability", created.id, "Disponibilité déclarée")
    return created
  })
}
/** Retire une plage. `onlyEmployeeId` renseigné : la plage doit appartenir à ce salarié (espace du salarié). */
export async function deleteAvailability(db: Db, ctx: ComfortCtx, availabilityId: string, onlyEmployeeId?: string): Promise<ComfortResult> {
  return inTx(db, async (tx) => {
    const n = await tx.employeeAvailability.deleteMany({ where: { id: availabilityId, companyId: ctx.companyId, ...(onlyEmployeeId ? { employeeId: onlyEmployeeId } : {}) } })
    if (n.count !== 1) fail(COMFORT_ERRORS.availability)
    await audit(tx, ctx, "DELETED", "EmployeeAvailability", availabilityId, "Disponibilité retirée")
    return undefined
  })
}
export interface SlotRow extends Slot { id: string; employeeId: string }
export async function listAvailabilityView(db: Db, companyId: string) {
  const [employees, slots] = await Promise.all([
    activeEmployees(db, companyId),
    db.employeeAvailability.findMany({ where: { companyId }, orderBy: [{ weekday: "asc" }, { startMinute: "asc" }], take: 20000, select: { id: true, employeeId: true, weekday: true, startMinute: true, endMinute: true } }),
  ])
  return { employees, slots: slots as SlotRow[] }
}
export async function listMyAvailability(db: Db, companyId: string, employeeId: string): Promise<SlotRow[]> {
  return db.employeeAvailability.findMany({ where: { companyId, employeeId }, orderBy: [{ weekday: "asc" }, { startMinute: "asc" }], take: MAX_SLOTS_PER_EMPLOYEE + 1, select: { id: true, employeeId: true, weekday: true, startMinute: true, endMinute: true } })
}

/** Lot 33 : plages déclarées des salariés affichés dans le planning (société de la session), par salarié. */
export async function availabilityByEmployee(db: Db, companyId: string, employeeIds: readonly string[]): Promise<Map<string, Slot[]>> {
  const out = new Map<string, Slot[]>()
  if (employeeIds.length === 0) return out
  const rows = await db.employeeAvailability.findMany({ where: { companyId, employeeId: { in: [...employeeIds] } }, take: 20000, select: { employeeId: true, weekday: true, startMinute: true, endMinute: true } })
  for (const r of rows) out.set(r.employeeId, [...(out.get(r.employeeId) ?? []), { weekday: r.weekday, startMinute: r.startMinute, endMinute: r.endMinute }])
  return out
}

// ───────────────────────────── créneau à remplacer ─────────────────────────────

/** Marque (ou démarque) un créneau « à remplacer » : le salarié prévu ne peut pas venir. */
export async function setShiftToReplace(db: Db, ctx: ComfortCtx, shiftId: string, toReplace: boolean): Promise<ComfortResult> {
  return inTx(db, async (tx) => {
    const n = await tx.workShift.updateMany({ where: { id: shiftId, companyId: ctx.companyId }, data: { toReplace } })
    if (n.count !== 1) fail(COMFORT_ERRORS.shift)
    // Lot 8 : un remplacement annulé retire les propositions encore sans réponse.
    if (!toReplace) await closePendingOffers(tx, ctx.companyId, shiftId)
    await audit(tx, ctx, "UPDATED", "WorkShift", shiftId, toReplace ? "Créneau marqué à remplacer" : "Créneau : remplacement annulé")
    return undefined
  })
}

/** Confie un créneau « à remplacer » à un autre salarié, après les mêmes contrôles qu'à la création d'un créneau. */
export async function reassignShift(db: Db, ctx: ComfortCtx, shiftId: string, toEmployeeId: string): Promise<ComfortResult<{ monday: string }>> {
  const timeZone = await companyTimeZone(db, ctx.companyId)
  return inTx(db, async (tx) => {
    const found = await tx.workShift.findFirst({ where: { id: shiftId, companyId: ctx.companyId }, select: { id: true, employeeId: true } })
    const before = found ?? fail(COMFORT_ERRORS.shift)
    const target = await activeEmployee(tx, ctx.companyId, toEmployeeId)
    if (target.id === before.employeeId) fail(COMFORT_ERRORS.sameEmployee)
    for (const id of [before.employeeId, target.id].sort()) await lockEmployee(tx, id)
    // Relecture sous verrou : le créneau a pu être confié ou démarqué entre-temps.
    const fresh = await tx.workShift.findFirst({ where: { id: shiftId, companyId: ctx.companyId, employeeId: before.employeeId }, select: { id: true, startAt: true, endAt: true, toReplace: true } })
    const shift = fresh ?? fail(COMFORT_ERRORS.shift)
    if (!shift.toReplace) fail(COMFORT_ERRORS.notToReplace)
    const day = await assertCanTakeOver(tx, ctx.companyId, shift, target.id, timeZone)
    await tx.workShift.updateMany({ where: { id: shift.id, companyId: ctx.companyId }, data: { employeeId: target.id, toReplace: false } })
    await closePendingOffers(tx, ctx.companyId, shift.id)
    await audit(tx, ctx, "UPDATED", "WorkShift", shift.id, "Créneau confié à un remplaçant")
    return { monday: formatDay(mondayOf(day)) }
  })
}

/** Contrôles communs avant qu'un salarié reprenne un créneau : ni absent toute la journée, ni déjà pris sur ces heures. */
async function assertCanTakeOver(tx: Tx, companyId: string, shift: { startAt: Date; endAt: Date }, targetId: string, timeZone: string): Promise<Date> {
  const day = parseDay(localParts(shift.startAt, timeZone).day) as Date
  const absent = await tx.absence.count({ where: { companyId, employeeId: targetId, status: "APPROVED", startDate: { lte: day }, endDate: { gte: day }, NOT: [{ startDate: day, startsAfternoon: true }, { endDate: day, endsAtNoon: true }] } })
  if (absent > 0) fail(COMFORT_ERRORS.absent)
  const near = await tx.workShift.findMany({ where: { companyId, employeeId: targetId, startAt: { lt: shift.endAt }, endAt: { gt: shift.startAt } }, select: { startAt: true, endAt: true }, take: 5 })
  if (near.some((o) => shiftsOverlap(o, shift))) fail(COMFORT_ERRORS.busy)
  return day
}

// ───────────────────────────── lot 8 : proposition du remplacement au salarié ─────────────────────────────

/** Retire les propositions sans réponse d'un créneau (créneau confié, démarqué, modifié ou supprimé). */
export async function closePendingOffers(tx: Tx, companyId: string, shiftId: string, exceptOfferId?: string) {
  await tx.shiftOffer.updateMany({ where: { companyId, shiftId, status: "PENDING", ...(exceptOfferId ? { NOT: { id: exceptOfferId } } : {}) }, data: { status: "CANCELLED", respondedAt: new Date() } })
}
const slotText = (shift: { startAt: Date; endAt: Date }, timeZone: string) => {
  const a = localParts(shift.startAt, timeZone), b = localParts(shift.endAt, timeZone)
  const clock = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`
  return `${longDay(parseDay(a.day) as Date)}, de ${clock(a.minute)} à ${clock(b.minute)}`
}

/** Propose un créneau « à remplacer » à un salarié : il reçoit un message et répond lui-même dans « Mon planning ». */
export async function proposeShift(db: Db, ctx: ComfortCtx, shiftId: string, toEmployeeId: string, now: Date): Promise<ComfortResult<{ id: string }>> {
  const timeZone = await companyTimeZone(db, ctx.companyId)
  return inTx(db, async (tx) => {
    const found = await tx.workShift.findFirst({ where: { id: shiftId, companyId: ctx.companyId }, select: { id: true, employeeId: true } })
    const before = found ?? fail(COMFORT_ERRORS.shift)
    const target = await tx.employee.findFirst({ where: { id: toEmployeeId, companyId: ctx.companyId, active: true }, select: { id: true, userId: true } }) ?? fail(COMFORT_ERRORS.employee)
    if (target.id === before.employeeId) fail(COMFORT_ERRORS.sameEmployee)
    for (const id of [before.employeeId, target.id].sort()) await lockEmployee(tx, id)
    const shift = await tx.workShift.findFirst({ where: { id: shiftId, companyId: ctx.companyId, employeeId: before.employeeId }, select: { id: true, startAt: true, endAt: true, toReplace: true } }) ?? fail(COMFORT_ERRORS.shift)
    if (!shift.toReplace) fail(COMFORT_ERRORS.notToReplace)
    if (shift.startAt.getTime() <= now.getTime()) fail(COMFORT_ERRORS.started)
    await assertCanTakeOver(tx, ctx.companyId, shift, target.id, timeZone)
    const pending = await tx.shiftOffer.count({ where: { companyId: ctx.companyId, shiftId: shift.id, employeeId: target.id, status: "PENDING" } })
    if (pending > 0) fail(COMFORT_ERRORS.alreadyOffered)
    const created = await tx.shiftOffer.create({ data: { companyId: ctx.companyId, shiftId: shift.id, employeeId: target.id, createdById: ctx.userId }, select: { id: true } })
    await tx.notification.create({ data: { userId: target.userId, companyId: ctx.companyId, type: "ASSIGNMENT_CREATED", title: "Un remplacement vous est proposé", message: `Créneau du ${slotText(shift, timeZone)}. Acceptez ou refusez dans « Mon planning ».`, link: "/planning/moi" } })
    await audit(tx, ctx, "CREATED", "ShiftOffer", created.id, "Remplacement proposé à un salarié")
    return created
  })
}

/** Le responsable retire une proposition encore sans réponse. */
export async function cancelShiftOffer(db: Db, ctx: ComfortCtx, offerId: string): Promise<ComfortResult> {
  return inTx(db, async (tx) => {
    const n = await tx.shiftOffer.updateMany({ where: { id: offerId, companyId: ctx.companyId, status: "PENDING" }, data: { status: "CANCELLED", respondedAt: new Date() } })
    if (n.count !== 1) fail(COMFORT_ERRORS.offer)
    await audit(tx, ctx, "UPDATED", "ShiftOffer", offerId, "Proposition de remplacement retirée")
    return undefined
  })
}

/**
 * Réponse du salarié à SA proposition (`self.employeeId` vient de la session, jamais du formulaire). Accepter refait,
 * sous verrou, les contrôles de « Confier » : le créneau lui revient, les autres propositions tombent. Dans les deux cas
 * les responsables sont prévenus.
 */
export async function respondToShiftOffer(db: Db, self: ComfortCtx & { employeeId: string }, offerId: string, accept: boolean, now: Date): Promise<ComfortResult<{ accepted: boolean }>> {
  const timeZone = await companyTimeZone(db, self.companyId)
  return inTx(db, async (tx) => {
    const mine = { id: offerId, companyId: self.companyId, employeeId: self.employeeId, status: "PENDING" as const }
    const offer = await tx.shiftOffer.findFirst({ where: mine, select: { id: true, shiftId: true, shift: { select: { employeeId: true } } } }) ?? fail(COMFORT_ERRORS.offer)
    const me = await tx.employee.findFirst({ where: { id: self.employeeId, companyId: self.companyId, active: true }, select: { firstName: true, lastName: true } }) ?? fail(COMFORT_ERRORS.employee)
    for (const id of [offer.shift.employeeId, self.employeeId].sort()) await lockEmployee(tx, id)
    // Relecture sous verrou : la proposition a pu être retirée, le créneau confié à un autre.
    if ((await tx.shiftOffer.count({ where: mine })) !== 1) fail(COMFORT_ERRORS.offer)
    const shift = await tx.workShift.findFirst({ where: { id: offer.shiftId, companyId: self.companyId }, select: { id: true, employeeId: true, startAt: true, endAt: true, toReplace: true } }) ?? fail(COMFORT_ERRORS.offerGone)
    if (accept) {
      if (!shift.toReplace || shift.employeeId !== offer.shift.employeeId) fail(COMFORT_ERRORS.offerGone)
      if (shift.startAt.getTime() <= now.getTime()) fail(COMFORT_ERRORS.started)
      await assertCanTakeOver(tx, self.companyId, shift, self.employeeId, timeZone)
      await tx.workShift.updateMany({ where: { id: shift.id, companyId: self.companyId }, data: { employeeId: self.employeeId, toReplace: false } })
      await closePendingOffers(tx, self.companyId, shift.id, offer.id)
    }
    await tx.shiftOffer.updateMany({ where: mine, data: { status: accept ? "ACCEPTED" : "DECLINED", respondedAt: now } })
    await audit(tx, self, "UPDATED", "ShiftOffer", offer.id, accept ? "Remplacement accepté par le salarié" : "Remplacement refusé par le salarié")
    if (accept) await audit(tx, self, "UPDATED", "WorkShift", shift.id, "Créneau repris par un remplaçant")
    const recipients = await deadlineRecipients(tx, self.companyId)
    const name = `${me.firstName} ${me.lastName}`.trim()
    if (recipients.length > 0) await tx.notification.createMany({ data: recipients.map(({ id: userId }) => ({
      userId, companyId: self.companyId, type: "ASSIGNMENT_CREATED" as const,
      title: accept ? "Remplacement accepté" : "Remplacement refusé",
      message: accept ? `${name} reprend le créneau du ${slotText(shift, timeZone)}.` : `${name} ne peut pas reprendre le créneau du ${slotText(shift, timeZone)}. Il reste à remplacer.`,
      link: accept ? "/planning-horaire" : "/planning-horaire/remplacements",
    })) })
    return { accepted: accept }
  })
}

export interface MyOffer { id: string; day: string; startMinute: number; endMinute: number; endsNextDay: boolean; workMinutes: number; position: string | null }
/** Propositions de remplacement en attente pour le salarié connecté (créneau encore à remplacer et pas commencé). */
export async function listMyShiftOffers(db: Db, companyId: string, employeeId: string, now: Date): Promise<MyOffer[]> {
  const timeZone = await companyTimeZone(db, companyId)
  const offers = await db.shiftOffer.findMany({
    where: { companyId, employeeId, status: "PENDING", shift: { toReplace: true, startAt: { gt: now } } }, orderBy: [{ shift: { startAt: "asc" } }], take: 50,
    select: { id: true, shift: { select: { startAt: true, endAt: true, breakMinutes: true, position: true } } },
  })
  return offers.map((o) => {
    const a = localParts(o.shift.startAt, timeZone), b = localParts(o.shift.endAt, timeZone)
    return { id: o.id, day: a.day, startMinute: a.minute, endMinute: b.minute, endsNextDay: a.day !== b.day, workMinutes: shiftWorkMinutes(o.shift), position: o.shift.position }
  })
}

export interface OfferRow { id: string; employeeId: string; name: string; status: "PENDING" | "DECLINED" }
export interface ReplacementRow { id: string; employee: string; day: string; startMinute: number; endMinute: number; workMinutes: number; position: string | null; suggestions: Suggestion[]; offers: OfferRow[] }
/** Créneaux « à remplacer » à venir (et ceux commencés depuis moins de 12 h), avec les remplaçants suggérés. */
export async function listReplacementsView(db: Db, companyId: string, now: Date): Promise<{ rows: ReplacementRow[]; timeZone: string }> {
  const timeZone = await companyTimeZone(db, companyId)
  const open = await db.workShift.findMany({
    where: { companyId, toReplace: true, startAt: { gte: new Date(now.getTime() - 12 * 3_600_000) } }, orderBy: [{ startAt: "asc" }], take: 100,
    select: { id: true, employeeId: true, startAt: true, endAt: true, breakMinutes: true, position: true },
  })
  if (open.length === 0) return { rows: [], timeZone }
  const days = open.map((s) => parseDay(localParts(s.startAt, timeZone).day) as Date)
  const firstMonday = mondayOf(days.reduce((a, b) => (a < b ? a : b))), lastSunday = addDays(mondayOf(days.reduce((a, b) => (a > b ? a : b))), 6)
  const from = localToUtc(firstMonday, 0, timeZone), to = localToUtc(addDays(lastSunday, 1), 0, timeZone)
  const [employees, slots, contracts, absences, shifts] = await Promise.all([
    activeEmployees(db, companyId),
    db.employeeAvailability.findMany({ where: { companyId }, take: 20000, select: { employeeId: true, weekday: true, startMinute: true, endMinute: true } }),
    db.employeeContract.findMany({ where: { companyId, startDate: { lte: lastSunday }, OR: [{ endDate: null }, { endDate: { gte: firstMonday } }] }, take: 5000, select: { id: true, employeeId: true, type: true, startDate: true, endDate: true, weeklyMinutes: true, hourlyRateCents: true, monthlyBaseCents: true } }),
    db.absence.findMany({ where: { companyId, status: "APPROVED", startDate: { lte: lastSunday }, endDate: { gte: firstMonday } }, take: 5000, select: { employeeId: true, startDate: true, endDate: true, startsAfternoon: true, endsAtNoon: true } }),
    db.workShift.findMany({ where: { companyId, startAt: { gte: from, lt: to } }, take: 20000, select: { id: true, employeeId: true, startAt: true, endAt: true, breakMinutes: true } }),
  ])
  const offers = await db.shiftOffer.findMany({ where: { companyId, shiftId: { in: open.map((s) => s.id) }, status: { in: ["PENDING", "DECLINED"] } }, orderBy: [{ createdAt: "asc" }], take: 1000, select: { id: true, shiftId: true, employeeId: true, status: true } })
  const nameOf = new Map(employees.map((e) => [e.id, `${e.lastName} ${e.firstName}`]))
  const holders = await db.employee.findMany({ where: { companyId, id: { in: [...new Set(open.map((s) => s.employeeId))] } }, select: { id: true, firstName: true, lastName: true } })
  for (const h of holders) nameOf.set(h.id, `${h.lastName} ${h.firstName}`)
  const rows = open.map((s, i): ReplacementRow => {
    const day = days[i], monday = mondayOf(day)
    const weekFrom = localToUtc(monday, 0, timeZone).getTime(), weekTo = localToUtc(addDays(monday, 7), 0, timeZone).getTime()
    const start = localParts(s.startAt, timeZone), end = localParts(s.endAt, timeZone)
    const lengthMinutes = Math.round((s.endAt.getTime() - s.startAt.getTime()) / 60_000)
    const candidates = employees.map((e): ReplacementCandidate => {
      const mine = shifts.filter((x) => x.employeeId === e.id)
      return {
        id: e.id, name: nameOf.get(e.id) ?? "",
        absent: absences.some((a) => a.employeeId === e.id && coversWholeDay(a, day)),
        busy: mine.some((x) => x.id !== s.id && shiftsOverlap(x, s)),
        slots: slots.filter((x) => x.employeeId === e.id),
        weeklyMinutes: contractAt((contracts as ContractLike[]).filter((c) => c.employeeId === e.id), day)?.weeklyMinutes ?? null,
        plannedMinutes: mine.filter((x) => x.id !== s.id && x.startAt.getTime() >= weekFrom && x.startAt.getTime() < weekTo).reduce((n, x) => n + shiftWorkMinutes(x), 0),
      }
    })
    const workMinutes = shiftWorkMinutes(s)
    return {
      id: s.id, employee: nameOf.get(s.employeeId) ?? "—", day: start.day, startMinute: start.minute, endMinute: end.minute, workMinutes, position: s.position,
      suggestions: rankReplacements({ employeeId: s.employeeId, weekday: weekdayOf(day), startMinute: start.minute, lengthMinutes, workMinutes }, candidates).slice(0, 5),
      // Une seule ligne par salarié : la proposition en attente l'emporte sur un refus plus ancien.
      offers: [...new Map(offers.filter((o) => o.shiftId === s.id).sort((x, y) => (x.status === "PENDING" ? 1 : 0) - (y.status === "PENDING" ? 1 : 0)).map((o) => [o.employeeId, { id: o.id, employeeId: o.employeeId, name: nameOf.get(o.employeeId) ?? "Salarié", status: o.status as OfferRow["status"] }])).values()],
    }
  })
  return { rows, timeZone }
}

// ───────────────────────────── échéances ─────────────────────────────

export async function createDeadline(db: Db, ctx: ComfortCtx, employeeId: string, input: Parameters<typeof planDeadline>[0]): Promise<ComfortResult<{ id: string }>> {
  const plan = planDeadline(input)
  if (!plan.ok) return plan
  return inTx(db, async (tx) => {
    const employee = await activeEmployee(tx, ctx.companyId, employeeId)
    const created = await tx.employeeDeadline.create({ data: { ...plan.value, companyId: ctx.companyId, employeeId: employee.id, createdById: ctx.userId }, select: { id: true } })
    await audit(tx, ctx, "CREATED", "EmployeeDeadline", created.id, "Échéance enregistrée")
    return created
  })
}
/** Nouvelle date (renouvellement) : les rappels repartent pour cette date, les reçus de l'ancienne restent comme trace. */
export async function setDeadlineDate(db: Db, ctx: ComfortCtx, deadlineId: string, dueDateInput: string): Promise<ComfortResult> {
  const dueDate = parseDay(dueDateInput)
  if (!dueDate) return { ok: false, error: COMFORT_ERRORS.dueDate }
  return inTx(db, async (tx) => {
    const n = await tx.employeeDeadline.updateMany({ where: { id: deadlineId, companyId: ctx.companyId }, data: { dueDate } })
    if (n.count !== 1) fail(COMFORT_ERRORS.deadline)
    await audit(tx, ctx, "UPDATED", "EmployeeDeadline", deadlineId, "Date d'échéance modifiée")
    return undefined
  })
}
/**
 * Lot 11 — relie l'échéance à une pièce du coffre des documents RH du MÊME salarié (ou la détache si `documentId` est
 * vide). La pièce doit être dans un état lisible ; une pièce d'un autre salarié ou d'une autre société est refusée.
 */
export async function linkDeadlineDocument(db: Db, ctx: ComfortCtx, deadlineId: string, documentId: string): Promise<ComfortResult> {
  return inTx(db, async (tx) => {
    const deadline = (await tx.employeeDeadline.findFirst({ where: { id: deadlineId, companyId: ctx.companyId }, select: { id: true, employeeId: true, documentId: true } })) ?? fail(COMFORT_ERRORS.deadline)
    if (!documentId) {
      if (deadline.documentId === null) return undefined
      await tx.employeeDeadline.updateMany({ where: { id: deadline.id, companyId: ctx.companyId }, data: { documentId: null } })
      await audit(tx, ctx, "UPDATED", "EmployeeDeadline", deadline.id, "Document détaché de l'échéance")
      return undefined
    }
    const doc = await tx.hrDocument.findFirst({ where: { id: documentId, companyId: ctx.companyId, employeeId: deadline.employeeId, status: { in: [...LINKABLE_DOCUMENT_STATUSES] } }, select: { id: true } })
    if (!doc) fail(COMFORT_ERRORS.deadlineDocument)
    if (deadline.documentId === documentId) return undefined
    await tx.employeeDeadline.updateMany({ where: { id: deadline.id, companyId: ctx.companyId }, data: { documentId } })
    await audit(tx, ctx, "UPDATED", "EmployeeDeadline", deadline.id, "Document relié à l'échéance")
    return undefined
  })
}
export async function deleteDeadline(db: Db, ctx: ComfortCtx, deadlineId: string): Promise<ComfortResult> {
  return inTx(db, async (tx) => {
    await tx.employeeDeadlineReminder.deleteMany({ where: { deadlineId, companyId: ctx.companyId } })
    const n = await tx.employeeDeadline.deleteMany({ where: { id: deadlineId, companyId: ctx.companyId } })
    if (n.count !== 1) fail(COMFORT_ERRORS.deadline)
    await audit(tx, ctx, "DELETED", "EmployeeDeadline", deadlineId, "Échéance supprimée")
    return undefined
  })
}
export interface DeadlineDocument { id: string; title: string; period: string }
export interface DeadlineRow {
  id: string; employee: string; active: boolean; label: string; dueDate: string; note: string | null; remaining: number
  /** Lot 11 : pièce suivie, et pièces du même salarié que l'on peut choisir à la place. */
  document: DeadlineDocument | null; choices: DeadlineDocument[]
}
export async function listDeadlinesView(db: Db, companyId: string, now: Date) {
  const timeZone = await companyTimeZone(db, companyId)
  const today = parseDay(localParts(now, timeZone).day) as Date
  const [employees, deadlines] = await Promise.all([
    activeEmployees(db, companyId),
    db.employeeDeadline.findMany({ where: { companyId }, orderBy: [{ dueDate: "asc" }], take: 2000, select: { id: true, employeeId: true, label: true, dueDate: true, note: true, document: { select: { id: true, title: true, period: true } }, employee: { select: { firstName: true, lastName: true, active: true } } } }),
  ])
  // Pièces lisibles des seuls salariés qui ont une échéance, les plus récentes d'abord.
  const concerned = [...new Set(deadlines.map((d) => d.employeeId))]
  const documents = concerned.length === 0 ? [] : await db.hrDocument.findMany({
    where: { companyId, employeeId: { in: concerned }, status: { in: [...LINKABLE_DOCUMENT_STATUSES] } }, orderBy: [{ createdAt: "desc" }, { id: "asc" }], take: 5000,
    select: { id: true, employeeId: true, title: true, period: true },
  })
  const choicesOf = (employeeId: string) => documents.filter((d) => d.employeeId === employeeId).slice(0, 100).map((d) => ({ id: d.id, title: d.title, period: d.period }))
  const rows = deadlines.map((d): DeadlineRow => ({
    id: d.id, employee: `${d.employee.lastName} ${d.employee.firstName}`, active: d.employee.active, label: d.label, dueDate: formatDay(d.dueDate), note: d.note,
    remaining: remainingDays(today, d.dueDate), document: d.document, choices: choicesOf(d.employeeId),
  }))
  return { employees, rows, today: formatDay(today) }
}

/** Administrateurs actifs de la société : compte ADMIN rattaché à elle, ou fiche ADMIN active chez elle. */
async function deadlineRecipients(db: Db | Tx, companyId: string): Promise<{ id: string; email: string | null }[]> {
  const users = await db.user.findMany({
    where: { active: true, OR: [{ companyId, role: "ADMIN" }, { employeeProfiles: { some: { companyId, active: true, role: "ADMIN" } } }] }, select: { id: true, email: true }, take: 200,
  })
  return users.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

export interface ReminderSummary { companies: number; candidates: number; created: number; alreadySent: number; emailsSent: number; emailsFailed: number }
/** Lot 11 — envoi d'un courrier de rappel ; fourni par l'appelant (le service ne connaît aucun fournisseur d'e-mail). */
export type ReminderMailer = (mail: { to: string; texts: { title: string; message: string }; documentTitle: string | null }) => Promise<void>
/**
 * Tâche quotidienne : pour chaque échéance d'un salarié actif à 30 jours ou moins (ou dépassée), prévient une fois chaque
 * administrateur au seuil atteint (30 jours, 7 jours, jour J). Le reçu unique rend un rejeu sans effet. Le jour est celui
 * du fuseau de la société. Lot 11 : avec `mailer`, chaque notification NOUVELLE est doublée d'un courrier, après son
 * enregistrement ; un courrier en échec est compté sans rien annuler ni être retenté (le reçu existe déjà).
 */
export async function runDeadlineReminders(db: Db, now: Date, mailer?: ReminderMailer): Promise<ReminderSummary> {
  const summary: ReminderSummary = { companies: 0, candidates: 0, created: 0, alreadySent: 0, emailsSent: 0, emailsFailed: 0 }
  const horizon = addDays(now, 32)
  const companies = await db.employeeDeadline.findMany({ where: { dueDate: { lte: horizon }, employee: { active: true, company: { active: true } } }, select: { companyId: true }, distinct: ["companyId"], take: 5000 })
  for (const { companyId } of companies) {
    summary.companies++
    const timeZone = await companyTimeZone(db, companyId)
    const todayKey = localParts(now, timeZone).day, today = parseDay(todayKey) as Date
    const recipients = await deadlineRecipients(db, companyId)
    if (recipients.length === 0) continue
    // Adresse choisie dans Paramètres : un seul courrier par échéance, au lieu d'un par administrateur.
    const chosen = mailer ? await companyNotificationAddress(db, companyId) : null
    const deadlines = await db.employeeDeadline.findMany({
      where: { companyId, dueDate: { lte: addDays(today, 30) }, employee: { active: true } }, take: 2000,
      select: { id: true, label: true, dueDate: true, document: { select: { title: true } }, employee: { select: { firstName: true, lastName: true } } },
    })
    for (const d of deadlines) {
      const remaining = remainingDays(today, d.dueDate), threshold = dueThreshold(remaining)
      if (threshold === null) continue
      summary.candidates++
      const texts = reminderTexts(threshold, remaining, `${d.employee.firstName} ${d.employee.lastName}`, d.label, formatDay(d.dueDate))
      let chosenDone = false
      for (const { id: recipientUserId, email } of recipients) {
        try {
          await db.$transaction(async (tx) => {
            await tx.employeeDeadlineReminder.create({ data: { companyId, deadlineId: d.id, dueDate: d.dueDate, thresholdDays: threshold, recipientUserId } })
            await tx.notification.create({ data: { userId: recipientUserId, companyId, type: threshold === 0 ? "EMPLOYEE_DEADLINE_EXPIRED" : "EMPLOYEE_DEADLINE_EXPIRING", title: texts.title, message: texts.message, link: "/planning-horaire/echeances" } })
          })
          summary.created++
        } catch (e) {
          if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") { summary.alreadySent++; continue }
          throw e
        }
        const to = chosen ?? email
        if (!mailer || !to || (chosen && chosenDone)) continue
        chosenDone = true
        try {
          await mailer({ to, texts, documentTitle: d.document?.title ?? null })
          summary.emailsSent++
        } catch {
          summary.emailsFailed++
        }
      }
    }
  }
  return summary
}

// ───────────────────────────── import des salariés ─────────────────────────────

/** E-mails (en minuscules) déjà rattachés à une fiche ACTIVE de la société, parmi ceux du fichier. */
export async function existingMemberEmails(db: Db, companyId: string, emails: readonly string[]): Promise<Set<string>> {
  if (emails.length === 0) return new Set()
  const found = await db.employee.findMany({ where: { companyId, active: true, user: { email: { in: [...emails], mode: "insensitive" } } }, take: 500, select: { user: { select: { email: true } } } })
  return new Set(found.map((e) => e.user.email.toLowerCase()))
}

/** Lot 17 : équipes de la société (actives ou archivées), pour le rattachement des lignes importées. */
export async function companyTeams(db: Db | Tx, companyId: string): Promise<{ id: string; name: string; active: boolean }[]> {
  return db.team.findMany({ where: { companyId }, take: 1000, orderBy: { name: "asc" }, select: { id: true, name: true, active: true } })
}

/** Lot 17 : rattache la fiche à l'équipe de la ligne, dans la transaction de la ligne ; la règle est recontrôlée ici. */
async function joinImportTeam(tx: Tx, ctx: ComfortCtx, row: ImportRow, employeeId: string): Promise<string> {
  const teams = await companyTeams(tx, ctx.companyId)
  const plan = planImportTeams([row], teams)
  const error = plan.errors.get(row.line)
  if (error) throw new Error(error)
  if (row.teamLead) {
    const team = await tx.team.create({ data: { name: row.team, color: "#0f3460", companyId: ctx.companyId, leaderId: employeeId }, select: { id: true } })
    await tx.employee.updateMany({ where: { id: employeeId, companyId: ctx.companyId, role: "EMPLOYEE" }, data: { role: "TEAM_LEADER" } })
    await tx.teamMember.create({ data: { teamId: team.id, employeeId } })
    await audit(tx, ctx, "CREATED", "Team", team.id, "Équipe créée par import Excel")
    return `chef de l'équipe « ${row.team} »`
  }
  const found = teams.filter((t) => t.active && teamKey(t.name) === teamKey(row.team))
  if (found.length !== 1) throw new Error(`Équipe : « ${row.team} » introuvable ; la ligne de son chef n'a pas été créée`)
  await tx.teamMember.create({ data: { teamId: found[0].id, employeeId } })
  return `membre de l'équipe « ${found[0].name} »`
}

export type ImportOutcome = { line: number; email: string; status: "CREATED" | "SKIPPED" | "FAILED"; message: string }
/**
 * Crée les fiches des lignes valides, une transaction par ligne (une ligne refusée n'annule pas les autres). Même règle de
 * rattachement que la création manuelle d'un salarié. Le mot de passe initial est un secret aléatoire jamais transmis :
 * l'accès se donne ensuite depuis « Employés » (renvoi de l'e-mail d'accès). Aucun e-mail n'est envoyé ici.
 */
export async function importEmployees(db: Db, ctx: ComfortCtx, rows: readonly ImportRow[], deps: { hashPassword: (password: string) => Promise<string>; randomPassword: () => string }): Promise<ImportOutcome[]> {
  const out: ImportOutcome[] = []
  // Lot 17 : les chefs d'abord, pour que leurs équipes existent quand les membres du même fichier les rejoignent.
  const ordered = [...rows].sort((a, b) => Number(Boolean(b.team && b.teamLead)) - Number(Boolean(a.team && a.teamLead)) || a.line - b.line)
  for (const row of ordered) {
    if (row.errors.length > 0) { out.push({ line: row.line, email: row.email, status: "SKIPPED", message: row.errors.join(" ; ") }); continue }
    let teamNote = ""
    try {
      await db.$transaction(async (tx) => {
        await attachEmployee(tx, { companyId: ctx.companyId, firstName: row.firstName, lastName: row.lastName, email: row.email, jobTitle: row.jobTitle, phone: row.phone, password: deps.randomPassword() }, deps.hashPassword)
        const profile = await tx.employee.findFirst({ where: { companyId: ctx.companyId, user: { email: { equals: row.email, mode: "insensitive" } } }, select: { id: true } })
        if (!profile) throw new Error("Fiche introuvable après création.")
        const hiredAt = row.hiredAt ? parseDay(row.hiredAt) : null
        if (hiredAt) await tx.employee.updateMany({ where: { id: profile.id, companyId: ctx.companyId }, data: { hiredAt } })
        await audit(tx, ctx, "CREATED", "Employee", profile.id, "Salarié créé par import Excel")
        // Lot 12 : contrat de la ligne, dans la même transaction (ligne entière annulée s'il ne peut pas être créé).
        if (row.contractType) {
          const plan = planContract({ type: row.contractType, startDate: row.hiredAt, endDate: row.contractEnd, weeklyHours: row.weeklyHours, hourlyRate: row.hourlyRate, monthlyBase: "" })
          if (!plan.ok) throw new Error(`Contrat : ${plan.error}`)
          const existing = await tx.employeeContract.findMany({ where: { companyId: ctx.companyId, employeeId: profile.id }, select: { startDate: true, endDate: true } })
          if (existing.some((c) => contractsOverlap(c, plan.value))) throw new Error("Contrat : un contrat existe déjà sur cette période pour ce salarié.")
          const contract = await tx.employeeContract.create({ data: { ...plan.value, companyId: ctx.companyId, employeeId: profile.id, createdById: ctx.userId }, select: { id: true } })
          await audit(tx, ctx, "CREATED", "EmployeeContract", contract.id, "Contrat créé par import Excel")
        }
        if (row.team) teamNote = await joinImportTeam(tx, ctx, row, profile.id)
      })
      out.push({ line: row.line, email: row.email, status: "CREATED", message: [row.contractType ? "Créé avec son contrat" : "Créé", teamNote].filter(Boolean).join(", ") })
    } catch (e) {
      const known = e instanceof Error && !("code" in e)
      out.push({ line: row.line, email: row.email, status: known && /appartient déjà/.test((e as Error).message) ? "SKIPPED" : "FAILED", message: known ? (e as Error).message : "Création impossible pour cette ligne." })
    }
  }
  return out.sort((a, b) => a.line - b.line)
}
