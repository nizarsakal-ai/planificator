"use server"
// Heures RH, lot 4 : actions serveur des acomptes et des réglages de l'export de paie (drapeaux HR_HOURS_ENABLED et
// HR_PAYROLL_ENABLED). Deux autorités distinctes :
//  - acomptes : ADMIN de la société de session (garde des heures RH) ;
//  - réglages de l'export : ADMIN habilité à la pré-paie (société pilote), puisqu'ils ne servent qu'à son export.
// Aucun identifiant de société n'est lu d'un formulaire ; retour explicite (RetourAction).
import { redirect } from "next/navigation"
import { prisma } from "@/lib/prisma"
import { serverNow } from "@/lib/billing/clock"
import { HrHoursAccessError, hrHoursAccessMessage, requireHrHoursAdmin, resolveHrSelf, type HrSelfContext } from "@/lib/hr-hours/access"
import { isHrHoursEnabled } from "@/lib/hr-hours/hr-hours-feature-flag"
import { parisToday } from "@/lib/equipment/equipment.core"
import { isHrPayrollEnabled } from "@/lib/hr-hours/hr-payroll-feature-flag"
import { PrepayAccessError, prepayAccessMessage, requirePrepayAdmin } from "@/lib/payroll-prep/access"
import { PAYROLL_DETAIL_ERRORS, PAYROLL_ELEMENTS } from "@/lib/payroll-prep/payroll-detail.core"
import * as svc from "@/lib/payroll-prep/payroll-detail.service"
import { planHoursRules } from "@/lib/hr-hours/hours-rules.core"
import { formulaireDe, retour, type RetourAction } from "@/lib/actions/retour-action"

const ID = /^[A-Za-z0-9_-]{1,64}$/
const TOO_LONG = "Saisie trop longue."
function champ(f: FormData, k: string, max: number): string | null {
  const v = f.get(k)
  const s = typeof v === "string" ? v.trim() : ""
  return s.length > max ? null : s
}
const id = (v: string | null) => (v && ID.test(v) ? v : "")
type Ctx = { companyId: string; userId: string }
type Outcome = { ok: true; okMessage: string } | { ok: false; error: string }

async function run(authority: "heures" | "pre-paie", fn: (ctx: Ctx) => Promise<Outcome>): Promise<RetourAction> {
  let result: Outcome
  try {
    if (!isHrPayrollEnabled()) throw new HrHoursAccessError("MODULE_DISABLED")
    result = await fn(authority === "heures" ? await requireHrHoursAdmin() : await requirePrepayAdmin())
  } catch (e) {
    if ((e instanceof HrHoursAccessError || e instanceof PrepayAccessError) && e.reason === "UNAUTHENTICATED") redirect("/login")
    if (e instanceof HrHoursAccessError) return retour(false, hrHoursAccessMessage(e.reason))
    if (e instanceof PrepayAccessError) return retour(false, prepayAccessMessage(e.reason))
    console.error("[heures-rh] action paie en échec", e instanceof Error ? e.name : "erreur")
    return retour(false, "Opération impossible pour le moment.")
  }
  return result.ok ? retour(true, result.okMessage) : retour(false, result.error)
}

// ───────────────────────────── acomptes ─────────────────────────────

export async function createAdvanceAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return run("heures", async (ctx) => {
    const month = champ(form, "month", 7), amount = champ(form, "amount", 30), note = champ(form, "note", 200)
    if (month === null) return { ok: false, error: PAYROLL_DETAIL_ERRORS.month }
    if (amount === null) return { ok: false, error: TOO_LONG }
    if (note === null) return { ok: false, error: PAYROLL_DETAIL_ERRORS.note }
    const r = await svc.createAdvance(prisma, ctx, id(champ(form, "employeeId", 64)), { month, amount, note })
    return r.ok ? { ok: true, okMessage: "Demande d'acompte enregistrée : elle attend votre décision." } : r
  })
}
export async function decideAdvanceAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return run("heures", async (ctx) => {
    const decision = champ(form, "decision", 10)
    if (decision !== "APPROVED" && decision !== "REJECTED") return { ok: false, error: PAYROLL_DETAIL_ERRORS.notFound }
    const r = await svc.decideAdvance(prisma, ctx, id(champ(form, "advanceId", 64)), decision, serverNow())
    return r.ok ? { ok: true, okMessage: decision === "APPROVED" ? "Acompte accordé : il sera retenu sur la paie du mois choisi." : "Acompte refusé." } : r
  })
}
export async function deleteAdvanceAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return run("heures", async (ctx) => {
    const r = await svc.deleteAdvance(prisma, ctx, id(champ(form, "advanceId", 64)))
    return r.ok ? { ok: true, okMessage: "Acompte supprimé." } : r
  })
}

// ───────────────────────────── acomptes demandés par le salarié (lot 9) ─────────────────────────────

/** Le salarié agit pour lui-même : la fiche vient de la session (jamais du formulaire), sans droit d'administrateur. */
async function runSelf(fn: (self: HrSelfContext) => Promise<Outcome>): Promise<RetourAction> {
  let result: Outcome
  try {
    if (!isHrHoursEnabled() || !isHrPayrollEnabled()) return retour(false, hrHoursAccessMessage("MODULE_DISABLED"))
    const self = await resolveHrSelf()
    if (self === "UNAUTHENTICATED") redirect("/login")
    if (!self) return retour(false, "Votre compte n'a pas de fiche salarié active dans cette entreprise.")
    result = await fn(self)
  } catch (e) {
    if (e && typeof e === "object" && "digest" in e) throw e
    console.error("[heures-rh] action acompte salarié en échec", e instanceof Error ? e.name : "erreur")
    return retour(false, "Opération impossible pour le moment.")
  }
  return result.ok ? retour(true, result.okMessage) : retour(false, result.error)
}
export async function requestMyAdvanceAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return runSelf(async (self) => {
    const month = champ(form, "month", 7), amount = champ(form, "amount", 30), note = champ(form, "note", 200)
    if (month === null) return { ok: false, error: PAYROLL_DETAIL_ERRORS.month }
    if (amount === null) return { ok: false, error: TOO_LONG }
    if (note === null) return { ok: false, error: PAYROLL_DETAIL_ERRORS.note }
    const r = await svc.requestMyAdvance(prisma, self, { month, amount, note }, parisToday(serverNow()))
    return r.ok ? { ok: true, okMessage: "Demande envoyée : votre responsable va l'accorder ou la refuser." } : r
  })
}
export async function cancelMyAdvanceAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return runSelf(async (self) => {
    const r = await svc.cancelMyAdvance(prisma, self, id(champ(form, "advanceId", 64)))
    return r.ok ? { ok: true, okMessage: "Demande retirée." } : r
  })
}

// ───────────────────────────── réglages de l'export ─────────────────────────────

export async function saveExportCodesAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return run("pre-paie", async (ctx) => {
    const raw: Record<string, string> = {}
    for (const element of PAYROLL_ELEMENTS) {
      const v = champ(form, `code_${element}`, 20)
      if (v === null) return { ok: false, error: PAYROLL_DETAIL_ERRORS.exportCode }
      raw[element] = v
    }
    const r = await svc.saveExportCodes(prisma, ctx, raw)
    return r.ok ? { ok: true, okMessage: `Codes enregistrés (${r.value.set} sur ${PAYROLL_ELEMENTS.length}).` } : r
  })
}
/** Lot 23 : règles de la convention collective pour le calcul des heures (plafond et taux uniques). */
export async function saveHoursRulesAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return run("pre-paie", async (ctx) => {
    const cap = champ(form, "complementaryCap", 10), complementaryRate = champ(form, "complementaryRatePct", 10), overtimeRate = champ(form, "overtimeRatePct", 10)
    // Lot 24 : plage de nuit et jours fériés cochés (sans la liste dans le formulaire : les 11 jours légaux).
    const nightStart = champ(form, "nightStartMinute", 5) ?? undefined, nightEnd = champ(form, "nightEndMinute", 5) ?? undefined
    const holidays = form.get("holidaysShown") === "1" ? form.getAll("holiday").filter((v): v is string => typeof v === "string").slice(0, 11) : undefined
    // Lot 53 : contingent annuel d'heures supplémentaires (vide : 220 h légales).
    const annualQuota = champ(form, "annualOvertimeQuotaHours", 6) ?? undefined
    const plan = planHoursRules({ cap: cap ?? "", complementaryRate: complementaryRate ?? "x", overtimeRate: overtimeRate ?? "x", nightStart, nightEnd, holidays, annualQuota })
    if (!plan.ok) return plan
    const r = await svc.saveHoursRules(prisma, ctx, plan.value)
    return r.ok ? { ok: true, okMessage: "Règles de la convention enregistrées. Elles s'appliquent aux prochains calculs (rapport d'heures, périodes de pré-paie non clôturées)." } : r
  })
}
export async function savePayrollNumbersAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return run("pre-paie", async (ctx) => {
    const raw: Record<string, string> = {}
    for (const [k, v] of form.entries()) {
      if (!k.startsWith("number_") || typeof v !== "string") continue
      const employeeId = k.slice("number_".length)
      if (!ID.test(employeeId)) continue
      if (Object.keys(raw).length >= 500) return { ok: false, error: TOO_LONG }
      if (v.trim().length > 20) return { ok: false, error: PAYROLL_DETAIL_ERRORS.payrollNumber }
      raw[employeeId] = v.trim()
    }
    const r = await svc.savePayrollNumbers(prisma, ctx, raw)
    return r.ok ? { ok: true, okMessage: `Matricules enregistrés (${r.value.set} salarié${r.value.set > 1 ? "s" : ""}).` } : r
  })
}
