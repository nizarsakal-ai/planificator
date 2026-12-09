/**
 * Heures RH, lot 3 : service du pointage (téléphone, tablette, saisie manuelle), des tablettes, des codes personnels et de
 * la validation des présences. Toute lecture et écriture est bornée par la société (session, ou tablette reconnue par son
 * jeton). Les écritures d'un même salarié passent l'une après l'autre (verrou consultatif de transaction).
 * Un badgeage ne se modifie ni ne se supprime : il s'annule avec un motif. `timeclocks` reste le résumé du jour (première
 * arrivée, dernier départ), recalculé ici après chaque écriture : la pré-paie et les écrans existants continuent de le lire.
 * Jeton de tablette : seule son empreinte SHA-256 est stockée. Code personnel : empreinte bcrypt, blocage après 5 essais.
 */
import { createHash, randomBytes } from "node:crypto"
import bcrypt from "bcryptjs"
import { Prisma, type PrismaClient } from "@prisma/client"
import { addDays, formatDay, localParts, localToUtc, parseDay } from "@/lib/hr-hours/hr-hours.core"
import { companyTimeZone } from "@/lib/hr-hours/hr-hours.service"
import {
  ATTENDANCE_ERRORS, ATTENDANCE_STATUSES, DIRECTION_LABEL, OPEN_PUNCH_MAX_MINUTES, STATUS_LABEL, assessDay, daySummary, isDoublePunch, lockAfter,
  nextDirection, pairPunches, planManualPunch, planPin, punchDistance, validPosition, validationBlocker, type AttendanceStatus, type DayAssessment, type PunchDirection, type PunchDistance, type PunchSource,
} from "@/lib/hr-hours/attendance.core"
import { placeDevicePunch, type TimelinePunch } from "@/lib/hr-hours/badge-reader.core"

type Db = PrismaClient
type Tx = Prisma.TransactionClient
/** `scope` (lot 7) : salariés sur lesquels le responsable peut agir. Absent ou `null` : toute la société (administrateur).
 * Liste : un chef d'équipe, limité aux membres de ses équipes ; tout autre salarié est traité comme introuvable. */
export interface AttendanceCtx { companyId: string; userId: string; scope?: readonly string[] | null }
const outOfScope = (ctx: AttendanceCtx, employeeId: string) => !!ctx.scope && !ctx.scope.includes(employeeId)
export type AttendanceResult<T = undefined> = { ok: true; value: T } | { ok: false; error: string }

class AttendanceFailure extends Error {
  constructor(readonly userMessage: string) { super(userMessage); this.name = "AttendanceFailure" }
}
const fail = (m: string): never => { throw new AttendanceFailure(m) }
async function inTx<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<AttendanceResult<T>> {
  try {
    return { ok: true, value: await db.$transaction(fn) }
  } catch (e) {
    if (e instanceof AttendanceFailure) return { ok: false, error: e.userMessage }
    throw e
  }
}
async function lockEmployee(tx: Tx, employeeId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`hr-attendance:${employeeId}`}))`
}
type Audited = "TimeclockEvent" | "KioskDevice" | "EmployeeKioskPin" | "AttendanceDay"
async function audit(tx: Tx, ctx: AttendanceCtx, action: "CREATED" | "UPDATED" | "DELETED", entityType: Audited, entityId: string, detail: string) {
  await tx.historyLog.create({ data: { companyId: ctx.companyId, actorId: ctx.userId, action, entityType, entityId, detail } })
}
async function activeEmployee(tx: Tx, companyId: string, employeeId: string) {
  const e = await tx.employee.findFirst({ where: { id: employeeId, companyId, active: true }, select: { id: true, firstName: true, lastName: true } })
  return e ?? fail(ATTENDANCE_ERRORS.employee)
}
const LIVE = { voidedAt: null } as const
const hhmm = (at: Date, timeZone: string) => { const m = localParts(at, timeZone).minute; return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}` }

// ───────────────────────────── résumé du jour ─────────────────────────────

/** Recalcule la ligne `timeclocks` du jour depuis les badgeages valides. Sans badgeage valide : heures remises à vide
 * (la ligne, si elle existe, est gardée). */
async function syncSummary(tx: Tx, companyId: string, employeeId: string, day: Date, worksiteId?: string | null) {
  const punches = await tx.timeclockEvent.findMany({ where: { companyId, employeeId, day, ...LIVE }, orderBy: [{ at: "asc" }, { id: "asc" }], select: { at: true, direction: true, lat: true, lng: true } })
  const { firstIn, lastOut } = daySummary(punches)
  const values = { checkInAt: firstIn?.at ?? null, checkInLat: firstIn?.lat ?? null, checkInLng: firstIn?.lng ?? null, checkOutAt: lastOut?.at ?? null, checkOutLat: lastOut?.lat ?? null, checkOutLng: lastOut?.lng ?? null }
  const existing = await tx.timeclock.findUnique({ where: { employeeId_date: { employeeId, date: day } }, select: { id: true } })
  if (existing) await tx.timeclock.update({ where: { id: existing.id }, data: { ...values, ...(worksiteId ? { worksiteId } : {}) } })
  else if (firstIn) await tx.timeclock.create({ data: { ...values, employeeId, companyId, date: day, worksiteId: worksiteId ?? null } })
}
/** Reprise : un pointage du jour fait avant l'activation du lot (ligne `timeclocks` sans badgeage) devient des badgeages. */
async function importLegacyDay(tx: Tx, companyId: string, employeeId: string, day: Date) {
  if (await tx.timeclockEvent.count({ where: { companyId, employeeId, day } }) > 0) return
  const legacy = await tx.timeclock.findUnique({ where: { employeeId_date: { employeeId, date: day } } })
  if (!legacy || legacy.companyId !== companyId || !legacy.checkInAt) return
  const position = (lat: number | null, lng: number | null) => (lat !== null && lng !== null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : {})
  await tx.timeclockEvent.create({ data: { companyId, employeeId, day, at: legacy.checkInAt, direction: "IN", source: "PHONE", ...position(legacy.checkInLat, legacy.checkInLng) } })
  if (legacy.checkOutAt && legacy.checkOutAt.getTime() > legacy.checkInAt.getTime()) await tx.timeclockEvent.create({ data: { companyId, employeeId, day, at: legacy.checkOutAt, direction: "OUT", source: "PHONE", ...position(legacy.checkOutLat, legacy.checkOutLng) } })
}
async function refuseIfValidated(tx: Tx, employeeId: string, day: Date) {
  if (await tx.attendanceDay.findUnique({ where: { employeeId_day: { employeeId, day } }, select: { id: true } })) fail(ATTENDANCE_ERRORS.validated)
}

// ───────────────────────────── badgeage (téléphone, tablette) ─────────────────────────────

export interface PunchOutcome { direction: PunchDirection; at: Date; day: string; time: string }
/** Enregistre le badgeage suivant du salarié : le sens est décidé ICI (jamais par l'appelant), sous verrou. */
async function punchInTx(tx: Tx, input: { companyId: string; employeeId: string; source: "PHONE" | "KIOSK"; kioskId?: string; position?: { lat: number; lng: number } | null; worksiteId?: string | null }, now: Date): Promise<PunchOutcome> {
  const employee = await activeEmployee(tx, input.companyId, input.employeeId)
  await lockEmployee(tx, employee.id)
  const timeZone = await companyTimeZone(tx, input.companyId)
  const today = parseDay(localParts(now, timeZone).day) as Date
  await importLegacyDay(tx, input.companyId, employee.id, today)
  const last = await tx.timeclockEvent.findFirst({
    where: { companyId: input.companyId, employeeId: employee.id, ...LIVE, at: { gte: new Date(now.getTime() - OPEN_PUNCH_MAX_MINUTES * 60_000), lte: now } },
    orderBy: [{ at: "desc" }, { id: "desc" }], select: { at: true, direction: true, day: true },
  })
  if (isDoublePunch(last, now)) fail(ATTENDANCE_ERRORS.double)
  const direction = nextDirection(last, now)
  const day = direction === "OUT" && last ? last.day : today
  await refuseIfValidated(tx, employee.id, day)
  let worksiteId: string | null = null
  if (direction === "IN" && input.worksiteId) worksiteId = (await tx.worksite.findFirst({ where: { id: input.worksiteId, companyId: input.companyId }, select: { id: true } }))?.id ?? null
  await tx.timeclockEvent.create({ data: { companyId: input.companyId, employeeId: employee.id, at: now, day, direction, source: input.source, kioskId: input.kioskId ?? null, lat: input.position?.lat ?? null, lng: input.position?.lng ?? null } })
  await syncSummary(tx, input.companyId, employee.id, day, worksiteId)
  return { direction, at: now, day: formatDay(day), time: hhmm(now, timeZone) }
}

/** Badgeage depuis le téléphone du salarié connecté (position facultative). */
export function punchFromPhone(db: Db, input: { companyId: string; employeeId: string; position: { lat: number; lng: number } | null; worksiteId?: string | null }, now: Date): Promise<AttendanceResult<PunchOutcome>> {
  return inTx(db, (tx) => punchInTx(tx, { ...input, source: "PHONE" }, now))
}

// ───────────────────────────── tablettes ─────────────────────────────

export const hashKioskToken = (token: string) => createHash("sha256").update(token, "utf8").digest("hex")
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/

/** Enregistre une tablette. Le jeton en clair n'est rendu qu'ICI, une fois, pour être posé dans le cookie de la tablette. */
export async function registerKiosk(db: Db, ctx: AttendanceCtx, name: string): Promise<AttendanceResult<{ id: string; token: string }>> {
  if (name.length < 1 || name.length > 80) return { ok: false, error: ATTENDANCE_ERRORS.kioskName }
  const token = randomBytes(32).toString("base64url")
  return inTx(db, async (tx) => {
    const created = await tx.kioskDevice.create({ data: { companyId: ctx.companyId, name, keyHash: hashKioskToken(token), createdById: ctx.userId }, select: { id: true } })
    await audit(tx, ctx, "CREATED", "KioskDevice", created.id, `Tablette de pointage « ${name} » enregistrée`)
    return { id: created.id, token }
  })
}
export function revokeKiosk(db: Db, ctx: AttendanceCtx, kioskId: string, now: Date): Promise<AttendanceResult> {
  return inTx(db, async (tx) => {
    const k = await tx.kioskDevice.findFirst({ where: { id: kioskId, companyId: ctx.companyId, revokedAt: null }, select: { id: true, name: true } })
    if (!k) fail(ATTENDANCE_ERRORS.kioskUnknown)
    await tx.kioskDevice.update({ where: { id: k!.id }, data: { revokedAt: now, revokedById: ctx.userId } })
    await audit(tx, ctx, "UPDATED", "KioskDevice", k!.id, `Tablette de pointage « ${k!.name} » retirée`)
    return undefined
  })
}
export interface KioskIdentity { id: string; companyId: string; name: string }
/** Tablette reconnue par son jeton (cookie) ; `null` si inconnue ou retirée. Note au passage la dernière utilisation. */
export async function kioskFromToken(db: Db, token: string | undefined, now: Date): Promise<KioskIdentity | null> {
  if (!token || !TOKEN_SHAPE.test(token)) return null
  const k = await db.kioskDevice.findUnique({ where: { keyHash: hashKioskToken(token) }, select: { id: true, companyId: true, name: true, revokedAt: true, lastSeenAt: true } })
  if (!k || k.revokedAt) return null
  if (!k.lastSeenAt || now.getTime() - k.lastSeenAt.getTime() > 5 * 60_000) await db.kioskDevice.update({ where: { id: k.id }, data: { lastSeenAt: now } })
  return { id: k.id, companyId: k.companyId, name: k.name }
}
/** Salariés proposés sur la tablette : actifs, avec un code personnel. Prénom et initiale du nom seulement. */
export async function kioskRoster(db: Db, companyId: string): Promise<{ id: string; label: string }[]> {
  const rows = await db.employee.findMany({ where: { companyId, active: true, kioskPins: { some: {} } }, orderBy: [{ firstName: "asc" }, { lastName: "asc" }], take: 500, select: { id: true, firstName: true, lastName: true } })
  return rows.map((e) => ({ id: e.id, label: `${e.firstName} ${e.lastName.slice(0, 1).toUpperCase()}.` }))
}
/** Badgeage sur tablette : code personnel vérifié, blocage après 5 essais faux d'affilée (15 minutes). Le compteur d'essais
 * est écrit hors de la transaction du badgeage : un essai faux est compté même si rien d'autre n'est enregistré. */
export async function punchFromKiosk(db: Db, kiosk: KioskIdentity, employeeId: string, pin: string, now: Date): Promise<AttendanceResult<PunchOutcome & { label: string }>> {
  const row = await db.employeeKioskPin.findFirst({ where: { employeeId, companyId: kiosk.companyId, employee: { active: true } }, select: { pinHash: true, lockedUntil: true, employee: { select: { firstName: true } } } })
  if (!row) return { ok: false, error: ATTENDANCE_ERRORS.wrongPin }
  if (row.lockedUntil && row.lockedUntil.getTime() > now.getTime()) return { ok: false, error: ATTENDANCE_ERRORS.locked }
  if (!/^\d{4,6}$/.test(pin) || !(await bcrypt.compare(pin, row.pinHash))) {
    const after = await db.employeeKioskPin.update({ where: { employeeId }, data: { failedAttempts: { increment: 1 } }, select: { failedAttempts: true } })
    const lockedUntil = lockAfter(after.failedAttempts, now)
    if (lockedUntil) await db.employeeKioskPin.update({ where: { employeeId }, data: { lockedUntil, failedAttempts: 0 } })
    return { ok: false, error: lockedUntil ? ATTENDANCE_ERRORS.locked : ATTENDANCE_ERRORS.wrongPin }
  }
  await db.employeeKioskPin.update({ where: { employeeId }, data: { failedAttempts: 0, lockedUntil: null } })
  const r = await inTx(db, (tx) => punchInTx(tx, { companyId: kiosk.companyId, employeeId, source: "KIOSK", kioskId: kiosk.id }, now))
  return r.ok ? { ok: true, value: { ...r.value, label: row.employee.firstName } } : r
}

// ───────────────────────────── codes personnels ─────────────────────────────

export async function setPin(db: Db, ctx: AttendanceCtx, employeeId: string, pin: string): Promise<AttendanceResult> {
  const plan = planPin(pin)
  if (!plan.ok) return plan
  const pinHash = await bcrypt.hash(plan.value, 10)
  return inTx(db, async (tx) => {
    const employee = await activeEmployee(tx, ctx.companyId, employeeId)
    await tx.employeeKioskPin.upsert({ where: { employeeId: employee.id }, create: { employeeId: employee.id, companyId: ctx.companyId, pinHash, updatedById: ctx.userId }, update: { pinHash, failedAttempts: 0, lockedUntil: null, updatedById: ctx.userId } })
    await audit(tx, ctx, "UPDATED", "EmployeeKioskPin", employee.id, `Code de pointage défini pour ${employee.firstName} ${employee.lastName}`)
    return undefined
  })
}
export function clearPin(db: Db, ctx: AttendanceCtx, employeeId: string): Promise<AttendanceResult> {
  return inTx(db, async (tx) => {
    const row = await tx.employeeKioskPin.findFirst({ where: { employeeId, companyId: ctx.companyId }, select: { employeeId: true, employee: { select: { firstName: true, lastName: true } } } })
    if (!row) fail(ATTENDANCE_ERRORS.employee)
    await tx.employeeKioskPin.delete({ where: { employeeId: row!.employeeId } })
    await audit(tx, ctx, "DELETED", "EmployeeKioskPin", row!.employeeId, `Code de pointage retiré pour ${row!.employee.firstName} ${row!.employee.lastName}`)
    return undefined
  })
}
export interface KioskAdminView {
  kiosks: { id: string; name: string; createdAt: Date; lastSeenAt: Date | null; revokedAt: Date | null }[]
  employees: { id: string; firstName: string; lastName: string; hasPin: boolean; locked: boolean }[]
}
export async function getKioskAdminView(db: Db, companyId: string, now: Date): Promise<KioskAdminView> {
  const [kiosks, employees, pins] = await Promise.all([
    db.kioskDevice.findMany({ where: { companyId }, orderBy: [{ revokedAt: { sort: "asc", nulls: "first" } }, { createdAt: "desc" }], take: 100, select: { id: true, name: true, createdAt: true, lastSeenAt: true, revokedAt: true } }),
    db.employee.findMany({ where: { companyId, active: true }, orderBy: [{ lastName: "asc" }, { firstName: "asc" }], take: 500, select: { id: true, firstName: true, lastName: true } }),
    db.employeeKioskPin.findMany({ where: { companyId }, select: { employeeId: true, lockedUntil: true } }),
  ])
  const byEmployee = new Map(pins.map((p) => [p.employeeId, p]))
  return { kiosks, employees: employees.map((e) => ({ ...e, hasPin: byEmployee.has(e.id), locked: (byEmployee.get(e.id)?.lockedUntil?.getTime() ?? 0) > now.getTime() })) }
}

// ───────────────────────────── corrections par un responsable ─────────────────────────────

export async function addManualPunch(db: Db, ctx: AttendanceCtx, employeeId: string, input: Parameters<typeof planManualPunch>[0], now: Date): Promise<AttendanceResult<{ id: string }>> {
  const timeZone = await companyTimeZone(db, ctx.companyId)
  const plan = planManualPunch(input, timeZone, now)
  if (!plan.ok) return plan
  const { day, at, direction, note } = plan.value
  if (outOfScope(ctx, employeeId)) return { ok: false, error: ATTENDANCE_ERRORS.employee }
  return inTx(db, async (tx) => {
    const employee = await activeEmployee(tx, ctx.companyId, employeeId)
    await lockEmployee(tx, employee.id)
    await refuseIfValidated(tx, employee.id, day)
    await importLegacyDay(tx, ctx.companyId, employee.id, day)
    const minute = new Date(Math.floor(at.getTime() / 60_000) * 60_000)
    if (await tx.timeclockEvent.count({ where: { companyId: ctx.companyId, employeeId: employee.id, direction, ...LIVE, at: { gte: minute, lt: new Date(minute.getTime() + 60_000) } } }) > 0) fail(ATTENDANCE_ERRORS.duplicate)
    const created = await tx.timeclockEvent.create({ data: { companyId: ctx.companyId, employeeId: employee.id, at, day, direction, source: "MANUAL", note, createdById: ctx.userId }, select: { id: true } })
    await syncSummary(tx, ctx.companyId, employee.id, day)
    await audit(tx, ctx, "CREATED", "TimeclockEvent", created.id, `${DIRECTION_LABEL[direction]} saisie à la main pour ${employee.firstName} ${employee.lastName}, le ${formatDay(day)} à ${hhmm(at, timeZone)} : ${note}`)
    return created
  })
}
export function voidPunch(db: Db, ctx: AttendanceCtx, punchId: string, reason: string, now: Date): Promise<AttendanceResult> {
  if (reason.length < 1 || reason.length > 300) return Promise.resolve({ ok: false, error: ATTENDANCE_ERRORS.reason })
  return inTx(db, async (tx) => {
    const found = await tx.timeclockEvent.findFirst({ where: { id: punchId, companyId: ctx.companyId, ...LIVE }, select: { id: true, employeeId: true, day: true, direction: true } })
    if (!found || outOfScope(ctx, found.employeeId)) fail(ATTENDANCE_ERRORS.punch)
    const p = found!
    await lockEmployee(tx, p.employeeId)
    await refuseIfValidated(tx, p.employeeId, p.day)
    const done = await tx.timeclockEvent.updateMany({ where: { id: p.id, companyId: ctx.companyId, ...LIVE }, data: { voidedAt: now, voidedById: ctx.userId, voidReason: reason } })
    if (done.count !== 1) fail(ATTENDANCE_ERRORS.punch)
    await syncSummary(tx, ctx.companyId, p.employeeId, p.day)
    await audit(tx, ctx, "UPDATED", "TimeclockEvent", p.id, `${DIRECTION_LABEL[p.direction]} du ${formatDay(p.day)} annulée : ${reason}`)
    return undefined
  })
}

// ───────────────────────────── présences ─────────────────────────────

export interface AttendancePunch { id: string; at: Date; time: string; direction: PunchDirection; source: PunchSource; note: string | null; voided: boolean; voidReason: string | null; nextDay: boolean; /** Lot 14 : distance au chantier du jour (téléphone avec position, chantier situé) ; sinon `null`. */ distance: PunchDistance | null }
export interface AttendanceRow {
  employee: { id: string; firstName: string; lastName: string; jobTitle: string | null }
  shifts: { start: string; end: string }[]
  punches: AttendancePunch[]
  /** Lot 14 : chantier choisi à l'arrivée ; `located` : ses coordonnées sont connues. */
  worksite: { name: string; located: boolean } | null
  excused: boolean
  assessment: DayAssessment
  validated: { status: AttendanceStatus; workedMinutes: number; lateMinutes: number; note: string | null; validatedAt: Date } | null
}
type Reader = Db | Tx
async function readDay(db: Reader, companyId: string, day: Date, now: Date, onlyEmployeeId?: string): Promise<{ timeZone: string; rows: AttendanceRow[] }> {
  const timeZone = await companyTimeZone(db, companyId)
  const from = localToUtc(day, 0, timeZone), to = localToUtc(addDays(day, 1), 0, timeZone)
  const one = onlyEmployeeId ? { employeeId: onlyEmployeeId } : {}
  const [shifts, punches, absences, validated, summaries] = await Promise.all([
    db.workShift.findMany({ where: { companyId, ...one, status: "PUBLISHED", startAt: { gte: from, lt: to } }, orderBy: [{ startAt: "asc" }], take: 5000, select: { employeeId: true, startAt: true, endAt: true, breakMinutes: true } }),
    db.timeclockEvent.findMany({ where: { companyId, ...one, day }, orderBy: [{ at: "asc" }, { id: "asc" }], take: 10000, select: { id: true, employeeId: true, at: true, direction: true, source: true, note: true, voidedAt: true, voidReason: true, lat: true, lng: true } }),
    db.absence.findMany({ where: { companyId, ...one, status: "APPROVED", startDate: { lte: day }, endDate: { gte: day } }, select: { employeeId: true } }),
    db.attendanceDay.findMany({ where: { companyId, ...one, day }, select: { employeeId: true, status: true, workedMinutes: true, lateMinutes: true, note: true, validatedAt: true } }),
    // Lot 14 : chantier choisi à l'arrivée (résumé du jour) ; un chantier d'une autre société n'est jamais repris.
    db.timeclock.findMany({ where: { companyId, ...one, date: day, worksiteId: { not: null } }, take: 5000, select: { employeeId: true, worksite: { select: { companyId: true, name: true, latitude: true, longitude: true } } } }),
  ])
  const siteOf = new Map(summaries.filter((s) => s.worksite?.companyId === companyId).map((s) => [s.employeeId, s.worksite as NonNullable<typeof s.worksite>]))
  const concerned = [...new Set([...shifts, ...punches, ...validated].map((x) => x.employeeId))]
  const employees = await db.employee.findMany({
    where: { companyId, ...(onlyEmployeeId ? { id: onlyEmployeeId } : { OR: [{ active: true }, { id: { in: concerned } }] }) },
    orderBy: [{ lastName: "asc" }, { firstName: "asc" }], take: 500, select: { id: true, firstName: true, lastName: true, jobTitle: true },
  })
  const dayKey = formatDay(day)
  const rows = employees.map((employee): AttendanceRow => {
    const own = punches.filter((p) => p.employeeId === employee.id)
    const ownShifts = shifts.filter((s) => s.employeeId === employee.id)
    const excused = absences.some((a) => a.employeeId === employee.id)
    const v = validated.find((x) => x.employeeId === employee.id)
    const site = siteOf.get(employee.id) ?? null
    return {
      employee, excused,
      worksite: site ? { name: site.name, located: validPosition(site.latitude, site.longitude) !== null } : null,
      shifts: ownShifts.map((s) => ({ start: hhmm(s.startAt, timeZone), end: hhmm(s.endAt, timeZone) })),
      punches: own.map((p) => ({ id: p.id, at: p.at, time: hhmm(p.at, timeZone), direction: p.direction, source: p.source, note: p.note, voided: !!p.voidedAt, voidReason: p.voidReason, nextDay: localParts(p.at, timeZone).day !== dayKey, distance: p.source === "PHONE" ? punchDistance(p, site) : null })),
      assessment: assessDay({ shifts: ownShifts, punches: own.filter((p) => !p.voidedAt), excused, now }),
      validated: v ? { status: v.status, workedMinutes: v.workedMinutes, lateMinutes: v.lateMinutes, note: v.note, validatedAt: v.validatedAt } : null,
    }
  })
  return { timeZone, rows }
}
export interface AttendanceView { timeZone: string; rows: AttendanceRow[]; counts: { toValidate: number; validated: number; blocked: number } }
/** Présences d'un jour : tous les salariés actifs, plus ceux qui ont un créneau, un badgeage ou une validation ce jour-là. */
export async function getAttendanceView(db: Db, companyId: string, day: Date, now: Date, scope?: readonly string[] | null): Promise<AttendanceView> {
  const read = await readDay(db, companyId, day, now)
  const timeZone = read.timeZone, rows = scope ? read.rows.filter((r) => scope.includes(r.employee.id)) : read.rows
  const pending = rows.filter((r) => !r.validated && r.assessment.suggestion)
  return { timeZone, rows, counts: { validated: rows.filter((r) => r.validated).length, toValidate: pending.filter((r) => !validationBlocker(r.assessment, null)).length, blocked: pending.filter((r) => !!validationBlocker(r.assessment, null)).length } }
}

async function validateInTx(tx: Tx, ctx: AttendanceCtx, employeeId: string, day: Date, chosen: AttendanceStatus | null, note: string | null, now: Date): Promise<string | null> {
  await lockEmployee(tx, employeeId)
  const { rows } = await readDay(tx, ctx.companyId, day, now, employeeId)
  const row = rows[0]
  if (!row) return ATTENDANCE_ERRORS.employee
  const blocker = validationBlocker(row.assessment, chosen)
  if (blocker) return blocker
  const status = (chosen ?? row.assessment.suggestion) as AttendanceStatus
  const a = row.assessment
  const values = { status, plannedMinutes: a.plannedMinutes, workedMinutes: a.workedMinutes, lateMinutes: status === "LATE" ? a.lateMinutes : 0, note, validatedById: ctx.userId, validatedAt: now }
  const saved = await tx.attendanceDay.upsert({ where: { employeeId_day: { employeeId, day } }, create: { ...values, companyId: ctx.companyId, employeeId, day }, update: values, select: { id: true } })
  await audit(tx, ctx, "UPDATED", "AttendanceDay", saved.id, `Présence du ${formatDay(day)} validée pour ${row.employee.firstName} ${row.employee.lastName} : ${STATUS_LABEL[status]}`)
  return null
}
function validDay(dayInput: string, timeZone: string, now: Date): AttendanceResult<Date> {
  const day = parseDay(dayInput)
  if (!day) return { ok: false, error: ATTENDANCE_ERRORS.day }
  if (formatDay(day) > localParts(now, timeZone).day) return { ok: false, error: ATTENDANCE_ERRORS.futureDay }
  return { ok: true, value: day }
}
/** Valide la journée d'un salarié. `status` vide : le statut proposé est retenu. Les minutes sont figées à cet instant. */
export async function validateAttendance(db: Db, ctx: AttendanceCtx, employeeId: string, input: { day: string; status: string; note: string }, now: Date): Promise<AttendanceResult> {
  const d = validDay(input.day, await companyTimeZone(db, ctx.companyId), now)
  if (!d.ok) return d
  if (input.status !== "" && !(ATTENDANCE_STATUSES as readonly string[]).includes(input.status)) return { ok: false, error: ATTENDANCE_ERRORS.status }
  if (input.note.length > 300) return { ok: false, error: ATTENDANCE_ERRORS.note }
  if (outOfScope(ctx, employeeId)) return { ok: false, error: ATTENDANCE_ERRORS.employee }
  return inTx(db, async (tx) => {
    const error = await validateInTx(tx, ctx, employeeId, d.value, input.status === "" ? null : (input.status as AttendanceStatus), input.note || null, now)
    if (error) fail(error)
    return undefined
  })
}
/** Valide d'un coup toutes les journées prêtes (statut proposé, aucun départ manquant) ; les autres sont laissées.
 * Jamais pour la journée en cours : un salarié sans badgeage à 10 heures serait noté absent pour toute la journée. */
export async function validateAllReady(db: Db, ctx: AttendanceCtx, dayInput: string, now: Date): Promise<AttendanceResult<{ validated: number; left: number }>> {
  const timeZone = await companyTimeZone(db, ctx.companyId)
  const d = validDay(dayInput, timeZone, now)
  if (!d.ok) return d
  if (formatDay(d.value) === localParts(now, timeZone).day) return { ok: false, error: ATTENDANCE_ERRORS.bulkToday }
  const { rows } = await readDay(db, ctx.companyId, d.value, now)
  const pending = rows.filter((r) => !r.validated && r.assessment.suggestion && !outOfScope(ctx, r.employee.id))
  let validated = 0
  for (const r of pending) {
    if (validationBlocker(r.assessment, null)) continue
    const one = await inTx(db, async (tx) => {
      if (await tx.attendanceDay.findUnique({ where: { employeeId_day: { employeeId: r.employee.id, day: d.value } }, select: { id: true } })) return false
      return (await validateInTx(tx, ctx, r.employee.id, d.value, null, null, now)) === null
    })
    if (one.ok && one.value) validated++
  }
  if (validated === 0) return { ok: false, error: ATTENDANCE_ERRORS.noneReady }
  return { ok: true, value: { validated, left: pending.length - validated } }
}
export function unvalidateAttendance(db: Db, ctx: AttendanceCtx, employeeId: string, dayInput: string): Promise<AttendanceResult> {
  const day = parseDay(dayInput)
  if (!day) return Promise.resolve({ ok: false, error: ATTENDANCE_ERRORS.day })
  if (outOfScope(ctx, employeeId)) return Promise.resolve({ ok: false, error: ATTENDANCE_ERRORS.notValidated })
  return inTx(db, async (tx) => {
    await lockEmployee(tx, employeeId)
    const row = await tx.attendanceDay.findFirst({ where: { employeeId, companyId: ctx.companyId, day }, select: { id: true } })
    if (!row) fail(ATTENDANCE_ERRORS.notValidated)
    await tx.attendanceDay.delete({ where: { id: row!.id } })
    await audit(tx, ctx, "DELETED", "AttendanceDay", row!.id, `Validation de la présence du ${formatDay(day)} annulée`)
    return undefined
  })
}

// ───────────────────────────── lectures pour le salarié et le rapport ─────────────────────────────

export interface MyDay { day: string; punches: { time: string; direction: PunchDirection; source: PunchSource }[]; next: PunchDirection; workedMinutes: number; validated: boolean }
/** État du jour du salarié connecté : ses badgeages valides, le sens du prochain, le temps déjà fait. */
export async function getMyDay(db: Db, companyId: string, employeeId: string, now: Date): Promise<MyDay> {
  const timeZone = await companyTimeZone(db, companyId)
  const dayKey = localParts(now, timeZone).day, day = parseDay(dayKey) as Date
  const [recent, own, validated] = await Promise.all([
    db.timeclockEvent.findFirst({ where: { companyId, employeeId, ...LIVE, at: { gte: new Date(now.getTime() - OPEN_PUNCH_MAX_MINUTES * 60_000), lte: now } }, orderBy: [{ at: "desc" }, { id: "desc" }], select: { at: true, direction: true, day: true } }),
    db.timeclockEvent.findMany({ where: { companyId, employeeId, ...LIVE, day }, orderBy: [{ at: "asc" }, { id: "asc" }], select: { at: true, direction: true, source: true } }),
    db.attendanceDay.findUnique({ where: { employeeId_day: { employeeId, day } }, select: { id: true } }),
  ])
  const next = nextDirection(recent, now)
  // Arrivée de la veille encore ouverte (travail de nuit) : ses badgeages sont ceux à montrer.
  const shown = next === "OUT" && recent && formatDay(recent.day) !== dayKey
    ? await db.timeclockEvent.findMany({ where: { companyId, employeeId, ...LIVE, day: recent.day }, orderBy: [{ at: "asc" }, { id: "asc" }], select: { at: true, direction: true, source: true } })
    : own
  const { pairs } = pairPunches(shown)
  const done = pairs.reduce((n, p) => n + Math.max(0, Math.round(((p.out?.at ?? now).getTime() - p.in.at.getTime()) / 60_000)), 0)
  return { day: dayKey, next, validated: !!validated, workedMinutes: done, punches: shown.map((p) => ({ time: hhmm(p.at, timeZone), direction: p.direction, source: p.source })) }
}

/** Pour le rapport d'heures : un aller-retour fermé = une ligne « arrivée, départ », et la liste des jours couverts par des
 * badgeages (pour ces jours-là, le résumé `timeclocks` n'est pas compté une seconde fois). */
export async function punchPairsForReport(db: Reader, companyId: string, from: Date, to: Date): Promise<{ pairs: { employeeId: string; day: string; checkInAt: Date; checkOutAt: Date | null }[]; coveredDays: Set<string> }> {
  const events = await db.timeclockEvent.findMany({ where: { companyId, ...LIVE, day: { gte: from, lte: to } }, orderBy: [{ at: "asc" }, { id: "asc" }], take: 50000, select: { employeeId: true, day: true, at: true, direction: true } })
  const groups = new Map<string, typeof events>()
  for (const e of events) { const k = `${e.employeeId}|${formatDay(e.day)}`; groups.set(k, [...(groups.get(k) ?? []), e]) }
  const pairs: { employeeId: string; day: string; checkInAt: Date; checkOutAt: Date | null }[] = []
  for (const [k, list] of groups) for (const p of pairPunches(list).pairs) pairs.push({ employeeId: k.split("|")[0], day: k.split("|")[1], checkInAt: p.in.at, checkOutAt: p.out?.at ?? null })
  return { pairs, coveredDays: new Set(groups.keys()) }
}

// ───────────────────────────── relevé de pointeuse (lot 6) ─────────────────────────────

export interface DeviceEntry { at: Date; deviceKey: string }
export type DeviceOutcome = { deviceKey: string; at: Date; status: "NEW"; direction: PunchDirection; day: string; time: string } | { deviceKey: string; at: Date; status: "DUPLICATE" | "DOUBLE" | "VALIDATED" }
class DryRunRollback extends Error {
  constructor(readonly outcomes: DeviceOutcome[]) { super("DRY_RUN"); this.name = "DryRunRollback" }
}
/**
 * Enregistre les badgeages d'une pointeuse pour UN salarié, du plus ancien au plus récent, sous le verrou du salarié.
 * Une ligne déjà importée (même clé, même annulée depuis) est ignorée ; un badgeage à moins d'une minute d'un autre est
 * un double appui ; une journée déjà validée n'est pas touchée. Le sens est décidé ICI, comme pour le téléphone.
 * `dryRun` : exactement le même calcul, puis tout est annulé (aperçu sans écriture).
 */
export async function importDevicePunches(db: Db, ctx: AttendanceCtx, employeeId: string, entries: readonly DeviceEntry[], opts: { dryRun: boolean }): Promise<AttendanceResult<DeviceOutcome[]>> {
  if (entries.length === 0) return { ok: true, value: [] }
  const sorted = [...entries].sort((a, b) => a.at.getTime() - b.at.getTime())
  try {
    return await inTx(db, async (tx) => {
      const employee = await activeEmployee(tx, ctx.companyId, employeeId)
      await lockEmployee(tx, employee.id)
      const timeZone = await companyTimeZone(tx, ctx.companyId)
      const known = new Set((await tx.timeclockEvent.findMany({ where: { companyId: ctx.companyId, deviceKey: { in: sorted.map((e) => e.deviceKey) } }, select: { deviceKey: true } })).map((r) => r.deviceKey))
      for (const dayKey of new Set(sorted.map((e) => localParts(e.at, timeZone).day))) await importLegacyDay(tx, ctx.companyId, employee.id, parseDay(dayKey) as Date)
      const from = new Date(sorted[0].at.getTime() - OPEN_PUNCH_MAX_MINUTES * 60_000), to = new Date(sorted[sorted.length - 1].at.getTime() + 60_000)
      const timeline: TimelinePunch[] = await tx.timeclockEvent.findMany({ where: { companyId: ctx.companyId, employeeId: employee.id, ...LIVE, at: { gte: from, lte: to } }, orderBy: [{ at: "asc" }, { id: "asc" }], take: 20000, select: { at: true, direction: true, day: true } })
      const validated = new Set((await tx.attendanceDay.findMany({ where: { companyId: ctx.companyId, employeeId: employee.id, day: { gte: addDays(parseDay(localParts(from, timeZone).day) as Date, -1) } }, select: { day: true } })).map((d) => formatDay(d.day)))
      const outcomes: DeviceOutcome[] = [], touched = new Set<string>()
      let firstId: string | null = null, created = 0
      for (const e of sorted) {
        if (known.has(e.deviceKey)) { outcomes.push({ deviceKey: e.deviceKey, at: e.at, status: "DUPLICATE" }); continue }
        known.add(e.deviceKey)
        const placed = placeDevicePunch(timeline, e.at, parseDay(localParts(e.at, timeZone).day) as Date)
        if (placed.skip) { outcomes.push({ deviceKey: e.deviceKey, at: e.at, status: "DOUBLE" }); continue }
        const day = formatDay(placed.day)
        if (validated.has(day)) { outcomes.push({ deviceKey: e.deviceKey, at: e.at, status: "VALIDATED" }); continue }
        const row = await tx.timeclockEvent.create({ data: { companyId: ctx.companyId, employeeId: employee.id, at: e.at, day: placed.day, direction: placed.direction, source: "DEVICE", deviceKey: e.deviceKey, createdById: ctx.userId }, select: { id: true } })
        firstId ??= row.id
        created++
        timeline.push({ at: e.at, direction: placed.direction, day: placed.day })
        touched.add(day)
        outcomes.push({ deviceKey: e.deviceKey, at: e.at, status: "NEW", direction: placed.direction, day, time: hhmm(e.at, timeZone) })
      }
      if (opts.dryRun) throw new DryRunRollback(outcomes)
      for (const day of touched) await syncSummary(tx, ctx.companyId, employee.id, parseDay(day) as Date)
      if (firstId) await audit(tx, ctx, "CREATED", "TimeclockEvent", firstId, `Relevé de pointeuse importé pour ${employee.firstName} ${employee.lastName} : ${created} badgeage${created > 1 ? "s" : ""}`)
      return outcomes
    })
  } catch (e) {
    if (e instanceof DryRunRollback) return { ok: true, value: e.outcomes }
    throw e
  }
}
