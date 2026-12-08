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

/** Lot 3 (pointage étendu, présences, tablettes) : même garde que le module, précédée du drapeau du lot. */
export async function hrAttendancePageAccess(): Promise<HrHoursContext | null> {
  if (!isHrAttendanceEnabled()) notFound()
  return hrHoursPageAccess()
}

/** Lot 4 (acomptes, paie préparée) : même garde que le module, précédée du drapeau du lot. */
export async function hrPayrollPageAccess(): Promise<HrHoursContext | null> {
  if (!isHrPayrollEnabled()) notFound()
  return hrHoursPageAccess()
}
