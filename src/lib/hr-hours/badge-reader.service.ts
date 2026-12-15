/**
 * Heures RH, lot 6 : service des relevés de pointeuse — numéros de badge des salariés, aperçu puis import d'un relevé.
 * Toute lecture et écriture est bornée par la société du contexte (session). L'écriture des badgeages passe par le
 * service du pointage (`importDevicePunches`) : mêmes verrous, même résumé du jour, même refus des journées validées.
 * L'aperçu fait exactement le même calcul que l'import, puis annule tout : il ne peut pas promettre autre chose.
 */
import { Prisma, type PrismaClient } from "@prisma/client"
import { localToUtc, parseDay } from "@/lib/hr-hours/hr-hours.core"
import { companyTimeZone } from "@/lib/hr-hours/hr-hours.service"
import { importDevicePunches, type DeviceOutcome } from "@/lib/hr-hours/attendance.service"
import { BADGE_ERRORS, ageSkip, deviceKeyOf, planBadgeCode, type DeviceRow, type DeviceSkip } from "@/lib/hr-hours/badge-reader.core"
import type { PunchDirection } from "@/lib/hr-hours/attendance.core"

type Db = PrismaClient
export interface BadgeCtx { companyId: string; userId: string }
export type BadgeResult<T = undefined> = { ok: true; value: T } | { ok: false; error: string }

const isUnique = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002"

export interface BadgeRosterRow { id: string; firstName: string; lastName: string; badgeCode: string | null }
/** Salariés actifs et leur numéro de badge éventuel. */
export async function listBadges(db: Db, companyId: string): Promise<BadgeRosterRow[]> {
  const rows = await db.employee.findMany({ where: { companyId, active: true }, orderBy: [{ lastName: "asc" }, { firstName: "asc" }], take: 500, select: { id: true, firstName: true, lastName: true, deviceBadges: { select: { badgeCode: true } } } })
  return rows.map((e) => ({ id: e.id, firstName: e.firstName, lastName: e.lastName, badgeCode: e.deviceBadges[0]?.badgeCode ?? null }))
}
/** Donne (ou remplace) le numéro de badge d'un salarié. Un numéro n'appartient qu'à un salarié de la société. */
export async function setBadge(db: Db, ctx: BadgeCtx, employeeId: string, rawCode: string): Promise<BadgeResult<string>> {
  const plan = planBadgeCode(rawCode)
  if (!plan.ok) return plan
  const badgeCode = plan.value
  try {
    return await db.$transaction(async (tx) => {
      const employee = await tx.employee.findFirst({ where: { id: employeeId, companyId: ctx.companyId, active: true }, select: { id: true } })
      if (!employee) return { ok: false as const, error: BADGE_ERRORS.employee }
      await tx.employeeDeviceBadge.upsert({ where: { employeeId: employee.id }, create: { employeeId: employee.id, companyId: ctx.companyId, badgeCode, updatedById: ctx.userId }, update: { badgeCode, updatedById: ctx.userId } })
      await tx.historyLog.create({ data: { companyId: ctx.companyId, actorId: ctx.userId, action: "UPDATED", entityType: "EmployeeDeviceBadge", entityId: employee.id, detail: "Numéro de badge de pointeuse enregistré" } })
      return { ok: true as const, value: badgeCode }
    })
  } catch (e) {
    if (isUnique(e)) return { ok: false, error: BADGE_ERRORS.taken }
    throw e
  }
}
export async function clearBadge(db: Db, ctx: BadgeCtx, employeeId: string): Promise<BadgeResult> {
  return db.$transaction(async (tx) => {
    const done = await tx.employeeDeviceBadge.deleteMany({ where: { employeeId, companyId: ctx.companyId } })
    if (done.count !== 1) return { ok: false as const, error: BADGE_ERRORS.none }
    await tx.historyLog.create({ data: { companyId: ctx.companyId, actorId: ctx.userId, action: "DELETED", entityType: "EmployeeDeviceBadge", entityId: employeeId, detail: "Numéro de badge de pointeuse retiré" } })
    return { ok: true as const, value: undefined }
  })
}

export type DeviceLineStatus = "NEW" | DeviceSkip
export interface DeviceLineResult { line: number; badge: string; day: string; time: string; employee: string | null; status: DeviceLineStatus; direction: PunchDirection | null; workDay: string | null }
export interface DeviceImportReport { lines: DeviceLineResult[]; counts: Record<DeviceLineStatus, number> }

const hhmmss = (r: DeviceRow) => `${String(Math.floor(r.minute / 60)).padStart(2, "0")}:${String(r.minute % 60).padStart(2, "0")}${r.second ? `:${String(r.second).padStart(2, "0")}` : ""}`

/**
 * Traite les lignes d'un relevé : heure locale de la société → instant, badge → salarié, puis, salarié par salarié,
 * le calcul commun du pointage. `dryRun` : aperçu sans aucune écriture.
 */
export async function processDeviceRows(db: Db, ctx: BadgeCtx, rows: readonly DeviceRow[], now: Date, opts: { dryRun: boolean }): Promise<DeviceImportReport> {
  const timeZone = await companyTimeZone(db, ctx.companyId)
  const badges = await db.employeeDeviceBadge.findMany({ where: { companyId: ctx.companyId, employee: { active: true } }, take: 1000, select: { badgeCode: true, employeeId: true, employee: { select: { firstName: true, lastName: true } } } })
  const byBadge = new Map(badges.map((b) => [b.badgeCode, b]))
  const lines: DeviceLineResult[] = []
  const perEmployee = new Map<string, { row: DeviceRow; at: Date; key: string; index: number }[]>()
  for (const row of rows) {
    const owner = byBadge.get(row.badge)
    const at = new Date(localToUtc(parseDay(row.day) as Date, row.minute, timeZone).getTime() + row.second * 1000)
    const base: DeviceLineResult = { line: row.line, badge: row.badge, day: row.day, time: hhmmss(row), employee: owner ? `${owner.employee.lastName} ${owner.employee.firstName}` : null, status: "NEW", direction: null, workDay: null }
    const index = lines.push(base) - 1
    if (!owner) { base.status = "UNKNOWN_BADGE"; continue }
    const age = ageSkip(at, now)
    if (age) { base.status = age; continue }
    const list = perEmployee.get(owner.employeeId) ?? []
    list.push({ row, at, key: deviceKeyOf(row.badge, at), index })
    perEmployee.set(owner.employeeId, list)
  }
  for (const [employeeId, list] of perEmployee) {
    // Deux lignes identiques du même fichier : la seconde est « déjà importée ».
    const firstOf = new Map<string, number>()
    const entries = list.filter((x) => { if (firstOf.has(x.key)) { lines[x.index].status = "DUPLICATE"; return false } firstOf.set(x.key, x.index); return true })
    const result = await importDevicePunches(db, ctx, employeeId, entries.map((x) => ({ at: x.at, deviceKey: x.key })), opts)
    const outcomes: DeviceOutcome[] = result.ok ? result.value : []
    for (const x of entries) {
      const o = outcomes.find((c) => c.deviceKey === x.key)
      const line = lines[x.index]
      if (!o) { line.status = "UNKNOWN_BADGE"; line.employee = null; continue } // salarié désactivé entre-temps
      line.status = o.status
      if (o.status === "NEW") { line.direction = o.direction; line.workDay = o.day }
    }
  }
  const counts: Record<DeviceLineStatus, number> = { NEW: 0, DUPLICATE: 0, DOUBLE: 0, VALIDATED: 0, FUTURE: 0, TOO_OLD: 0, UNKNOWN_BADGE: 0 }
  for (const l of lines) counts[l.status]++
  return { lines, counts }
}
