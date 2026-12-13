"use server"
// Heures RH, lot 2 : actions serveur des congés (ADMIN de la société de session, drapeaux HR_HOURS_ENABLED et
// HR_LEAVE_ENABLED). Aucun identifiant de société lu du formulaire. Retour explicite par état (RetourAction).
import { redirect } from "next/navigation"
import { prisma } from "@/lib/prisma"
import { HrHoursAccessError, hrHoursAccessMessage, requireHrHoursAdmin, type HrHoursContext } from "@/lib/hr-hours/access"
import { isHrLeaveEnabled } from "@/lib/hr-hours/hr-leave-feature-flag"
import * as svc from "@/lib/hr-hours/leave.service"
import { formulaireDe, retour, type RetourAction } from "@/lib/actions/retour-action"

const ID = /^[A-Za-z0-9_-]{1,64}$/
const TOO_LONG = "Saisie trop longue."
/** Valeur texte du champ, sans espaces de bord ; `null` si elle dépasse `max` (refusée, jamais tronquée). */
function champ(f: FormData, k: string, max: number): string | null {
  const v = f.get(k)
  const s = typeof v === "string" ? v.trim() : ""
  return s.length > max ? null : s
}
type Outcome = { ok: true; okMessage: string } | { ok: false; error: string }

async function run(fn: (ctx: HrHoursContext) => Promise<Outcome>): Promise<RetourAction> {
  let result: Outcome
  try {
    if (!isHrLeaveEnabled()) throw new HrHoursAccessError("MODULE_DISABLED")
    result = await fn(await requireHrHoursAdmin())
  } catch (e) {
    if (e instanceof HrHoursAccessError && e.reason === "UNAUTHENTICATED") redirect("/login")
    if (e instanceof HrHoursAccessError) return retour(false, hrHoursAccessMessage(e.reason))
    console.error("[heures-rh] action congés en échec", e instanceof Error ? e.name : "erreur")
    return retour(false, "Opération impossible pour le moment.")
  }
  return result.ok ? retour(true, result.okMessage) : retour(false, result.error)
}

export async function saveLeavePolicyAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return run(async (ctx) => {
    const kind = champ(form, "kind", 20), countingMethod = champ(form, "countingMethod", 20), accrualPerMonth = champ(form, "accrualPerMonth", 8)
    const annualAllowance = champ(form, "annualAllowance", 8), annualCap = champ(form, "annualCap", 8), periodStartMonth = champ(form, "periodStartMonth", 2), carryOverCap = champ(form, "carryOverCap", 8)
    if (carryOverCap === null || kind === null || countingMethod === null || accrualPerMonth === null || annualAllowance === null || annualCap === null || periodStartMonth === null) return { ok: false, error: TOO_LONG }
    const r = await svc.savePolicy(prisma, ctx, { kind, countingMethod, accrualPerMonth, annualAllowance, annualCap, periodStartMonth, carryOverCap, enabled: form.get("enabled") === "oui", allowAnticipated: form.get("allowAnticipated") === "oui" })
    return r.ok ? { ok: true, okMessage: "Règle enregistrée." } : r
  })
}

export async function addLeaveAdjustmentAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return run(async (ctx) => {
    const employeeId = champ(form, "employeeId", 64), kind = champ(form, "kind", 20), days = champ(form, "days", 8)
    const effectiveDate = champ(form, "effectiveDate", 10), reason = champ(form, "reason", 300)
    if (employeeId === null || kind === null || days === null || effectiveDate === null || reason === null) return { ok: false, error: TOO_LONG }
    const r = await svc.addAdjustment(prisma, ctx, ID.test(employeeId) ? employeeId : "", { kind, days, effectiveDate, reason })
    return r.ok ? { ok: true, okMessage: "Ajustement enregistré." } : r
  })
}
