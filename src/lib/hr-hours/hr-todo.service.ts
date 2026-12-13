/**
 * Heures RH, lot 7 : ce qui attend une décision côté RH, pour le tableau de bord. Trois compteurs, chacun borné par la
 * société et lu seulement si son lot est allumé (`null` sinon : la ligne n'est pas affichée). Lectures seules.
 *  - présences à valider : journées des 7 derniers jours (aujourd'hui exclu) avec un créneau publié et sans validation ;
 *  - échéances proches : échéances de salariés actifs dépassées ou à moins de 30 jours ;
 *  - créneaux à remplacer : créneaux marqués « à remplacer », à venir ou commencés depuis moins de 12 heures.
 * `scope` (chef d'équipe) : seules les présences de son équipe sont comptées ; les deux autres compteurs restent `null`.
 */
import type { PrismaClient } from "@prisma/client"
import { addDays, localParts, localToUtc, parseDay } from "@/lib/hr-hours/hr-hours.core"
import { companyTimeZone } from "@/lib/hr-hours/hr-hours.service"

export const TODO_ATTENDANCE_DAYS = 7
export const TODO_DEADLINE_DAYS = 30
export interface HrTodo { attendance: number | null; attendanceDay: string | null; deadlines: number | null; replacements: number | null }
export interface HrTodoFlags { attendance: boolean; comfort: boolean }

export async function getHrTodo(db: PrismaClient, companyId: string, now: Date, flags: HrTodoFlags, scope?: readonly string[] | null): Promise<HrTodo> {
  const todo: HrTodo = { attendance: null, attendanceDay: null, deadlines: null, replacements: null }
  const timeZone = await companyTimeZone(db, companyId)
  const today = parseDay(localParts(now, timeZone).day) as Date
  if (flags.attendance) {
    const first = addDays(today, -TODO_ATTENDANCE_DAYS)
    const one = scope ? { employeeId: { in: [...scope] } } : {}
    const [shifts, validated] = await Promise.all([
      db.workShift.findMany({ where: { companyId, ...one, status: "PUBLISHED", startAt: { gte: localToUtc(first, 0, timeZone), lt: localToUtc(today, 0, timeZone) } }, select: { employeeId: true, startAt: true }, take: 5000 }),
      db.attendanceDay.findMany({ where: { companyId, ...one, day: { gte: first, lt: today } }, select: { employeeId: true, day: true }, take: 5000 }),
    ])
    const done = new Set(validated.map((v) => `${v.employeeId}|${v.day.toISOString().slice(0, 10)}`))
    const pending = new Set(shifts.map((s) => `${s.employeeId}|${localParts(s.startAt, timeZone).day}`).filter((k) => !done.has(k)))
    todo.attendance = pending.size
    // Jour le plus ancien à traiter : le lien du tableau de bord y mène directement.
    todo.attendanceDay = pending.size === 0 ? null : [...pending].map((k) => k.split("|")[1]).sort()[0]
  }
  if (flags.comfort && !scope) {
    const [deadlines, replacements] = await Promise.all([
      db.employeeDeadline.count({ where: { companyId, employee: { active: true }, dueDate: { lte: addDays(today, TODO_DEADLINE_DAYS) } } }),
      db.workShift.count({ where: { companyId, toReplace: true, startAt: { gte: new Date(now.getTime() - 12 * 3_600_000) } } }),
    ])
    todo.deadlines = deadlines
    todo.replacements = replacements
  }
  return todo
}

export const hrTodoIsEmpty = (t: HrTodo) => !t.attendance && !t.deadlines && !t.replacements
