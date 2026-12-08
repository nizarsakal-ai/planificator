/**
 * Garde serveur des heures RH (lot 1). Même règle que les modules d'administration : drapeau contrôlé AVANT la session,
 * puis ADMIN ou SUPER_ADMIN avec la société active de la session. Le `companyId` vient toujours de la session.
 * Ne jamais importer ce fichier depuis un composant client.
 */
import { notFound, redirect } from "next/navigation"
import { auth } from "@/auth"
import { isHrHoursEnabled } from "@/lib/hr-hours/hr-hours-feature-flag"
import { isHrLeaveEnabled } from "@/lib/hr-hours/hr-leave-feature-flag"
import { isHrAttendanceEnabled } from "@/lib/hr-hours/hr-attendance-feature-flag"
import { isHrPayrollEnabled } from "@/lib/hr-hours/hr-payroll-feature-flag"
import { isHrComfortEnabled } from "@/lib/hr-hours/hr-comfort-feature-flag"
import { isHrMessagingEnabled } from "@/lib/hr-hours/hr-messaging-feature-flag"
import { isHrBadgeReaderEnabled } from "@/lib/hr-hours/hr-badge-reader-feature-flag"
import { prisma } from "@/lib/prisma"
import { teamScopeOf } from "@/lib/hr-hours/attendance.core"
import { pageDecision, resolveStockAccessCore, stockAccessMessage, type StockAccessResult, type StockContext, type StockDenial, type StockSessionLike } from "@/lib/stock/access"

export type HrHoursContext = StockContext
export type HrHoursDenial = StockDenial

export class HrHoursAccessError extends Error {
  constructor(readonly reason: HrHoursDenial) {
    super(`HR_HOURS_ACCESS_DENIED:${reason}`)
    this.name = "HrHoursAccessError"
  }
}

export async function resolveHrHoursAccess(): Promise<StockAccessResult> {
  if (!isHrHoursEnabled()) return { ok: false, reason: "MODULE_DISABLED" }
  let session: StockSessionLike | null
  try { session = await auth() } catch { return { ok: false, reason: "UNAUTHENTICATED" } }
  return resolveStockAccessCore(true, session)
}

/** Actions serveur : lève HrHoursAccessError si refus. */
export async function requireHrHoursAdmin(): Promise<HrHoursContext> {
  const r = await resolveHrHoursAccess()
  if (!r.ok) throw new HrHoursAccessError(r.reason)
  return r.context
}

/** Pages : contexte si habilité ; `null` si le refus est à rendre sur place (AdminOnlyNotice), avant toute lecture métier. */
export async function hrHoursPageAccess(): Promise<HrHoursContext | null> {
  const r = await resolveHrHoursAccess()
  if (r.ok) return r.context
  const decision = pageDecision(r.reason)
  if (decision === "NOT_FOUND") notFound()
  if (decision === "LOGIN") redirect("/login")
  return null
}

/** Export (Route Handler) : statut HTTP au lieu d'une redirection ; 404 si le module est désactivé. */
export function hrHoursDenialStatus(reason: HrHoursDenial): 401 | 403 | 404 {
  return reason === "MODULE_DISABLED" ? 404 : reason === "UNAUTHENTICATED" ? 401 : 403
}

export const hrHoursAccessMessage = stockAccessMessage

/** Lot 2 (congés) : même garde que le module, précédée du drapeau du lot ; 404 si le lot est éteint. */
export async function hrLeavePageAccess(): Promise<HrHoursContext | null> {
  if (!isHrLeaveEnabled()) notFound()
  return hrHoursPageAccess()
}

/** Lot 3 (pointage étendu, tablettes) : même garde que le module, précédée du drapeau du lot. */
export async function hrAttendancePageAccess(): Promise<HrHoursContext | null> {
  if (!isHrAttendanceEnabled()) notFound()
  return hrHoursPageAccess()
}

/**
 * Lot 7, présences : en plus des administrateurs (toute la société, `team: null`), un chef d'équipe voit et valide les
 * journées des membres ACTUELS des équipes ACTIVES qu'il dirige, et d'eux seuls (`team` = leurs fiches, la sienne exclue :
 * personne ne valide sa propre journée). Tout autre rôle est refusé. La liste est relue à chaque requête.
 */
export interface HrAttendanceScope { userId: string; companyId: string; team: string[] | null }
export type HrAttendanceScopeResult = { ok: true; scope: HrAttendanceScope } | { ok: false; reason: HrHoursDenial }
export async function resolveHrAttendanceScope(): Promise<HrAttendanceScopeResult> {
  if (!isHrHoursEnabled() || !isHrAttendanceEnabled()) return { ok: false, reason: "MODULE_DISABLED" }
  let session: StockSessionLike | null
  try { session = await auth() } catch { return { ok: false, reason: "UNAUTHENTICATED" } }
  const admin = resolveStockAccessCore(true, session)
  if (admin.ok) return { ok: true, scope: { userId: admin.context.userId, companyId: admin.context.companyId, team: null } }
  if (admin.reason !== "FORBIDDEN" || session?.user?.role !== "TEAM_LEADER") return admin
  const userId = (session.user.id ?? "").trim(), companyId = (session.user.companyId ?? "").trim()
  if (!companyId) return { ok: false, reason: "NO_COMPANY" }
  const leader = await prisma.employee.findFirst({
    where: { userId, companyId, active: true },
    select: { id: true, ledTeams: { where: { active: true, companyId }, select: { members: { where: { leftAt: null, employee: { companyId } }, select: { employeeId: true } } } } },
  })
  if (!leader || leader.ledTeams.length === 0) return { ok: false, reason: "FORBIDDEN" }
  return { ok: true, scope: { userId, companyId, team: teamScopeOf(leader.id, leader.ledTeams) } }
}
/** Actions serveur des présences : lève HrHoursAccessError si refus. */
export async function requireHrAttendanceScope(): Promise<HrAttendanceScope> {
  const r = await resolveHrAttendanceScope()
  if (!r.ok) throw new HrHoursAccessError(r.reason)
  return r.scope
}
/** Pages des présences : périmètre si habilité ; `null` si le refus est à rendre sur place. */
export async function hrAttendanceScopePageAccess(): Promise<HrAttendanceScope | null> {
  const r = await resolveHrAttendanceScope()
  if (r.ok) return r.scope
  const decision = pageDecision(r.reason)
  if (decision === "NOT_FOUND") notFound()
  if (decision === "LOGIN") redirect("/login")
  return null
}

/** Lot 4 (acomptes, paie préparée) : même garde que le module, précédée du drapeau du lot. */
export async function hrPayrollPageAccess(): Promise<HrHoursContext | null> {
  if (!isHrPayrollEnabled()) notFound()
  return hrHoursPageAccess()
}

/** Lot 5 (disponibilités, remplacements, échéances, import) : même garde que le module, précédée du drapeau du lot. */
export async function hrComfortPageAccess(): Promise<HrHoursContext | null> {
  if (!isHrComfortEnabled()) notFound()
  return hrHoursPageAccess()
}

/** Lot 5, espace du salarié : la fiche ACTIVE de la personne connectée dans la société de sa session, ou `null`. */
export interface HrSelfContext { companyId: string; userId: string; employeeId: string }
export async function resolveHrSelf(): Promise<HrSelfContext | "UNAUTHENTICATED" | null> {
  let session: StockSessionLike | null
  try { session = await auth() } catch { return "UNAUTHENTICATED" }
  const userId = session?.user?.id, companyId = session?.user?.companyId
  if (!userId) return "UNAUTHENTICATED"
  if (!companyId) return null
  const employee = await prisma.employee.findFirst({ where: { userId, companyId, active: true }, select: { id: true } })
  return employee ? { companyId, userId, employeeId: employee.id } : null
}
/** Page « Mes disponibilités » : 404 si le lot est éteint, connexion si besoin ; `null` si la personne n'a pas de fiche. */
export async function hrSelfPageAccess(): Promise<HrSelfContext | null> {
  if (!isHrComfortEnabled()) notFound()
  const r = await resolveHrSelf()
  if (r === "UNAUTHENTICATED") redirect("/login")
  return r
}

/** Lot 9, « Mes acomptes » : 404 si le module ou le lot paie est éteint, connexion si besoin ; `null` sans fiche active. */
export async function hrSelfPayrollPageAccess(): Promise<HrSelfContext | null> {
  if (!isHrHoursEnabled() || !isHrPayrollEnabled()) notFound()
  const r = await resolveHrSelf()
  if (r === "UNAUTHENTICATED") redirect("/login")
  return r
}

/** Lot 10, « Mon contrat » : 404 si le module est éteint, connexion si besoin ; `null` sans fiche active. */
export async function hrSelfContractPageAccess(): Promise<HrSelfContext | null> {
  if (!isHrHoursEnabled()) notFound()
  const r = await resolveHrSelf()
  if (r === "UNAUTHENTICATED") redirect("/login")
  return r
}

/** Lot 6, messagerie interne : 404 si le lot est éteint, connexion si besoin ; `null` si la personne n'a pas de fiche active. */
export async function hrMessagingPageAccess(): Promise<HrSelfContext | null> {
  if (!isHrMessagingEnabled()) notFound()
  const r = await resolveHrSelf()
  if (r === "UNAUTHENTICATED") redirect("/login")
  return r
}
/** Lot 6, relevés de pointeuse : même garde que le module, précédée du drapeau du lot. */
export async function hrBadgeReaderPageAccess(): Promise<HrHoursContext | null> {
  if (!isHrBadgeReaderEnabled()) notFound()
  return hrHoursPageAccess()
}
