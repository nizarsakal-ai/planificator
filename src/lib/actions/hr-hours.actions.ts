"use server"
// Heures RH, lot 1 : actions serveur (ADMIN de la société de session, drapeau HR_HOURS_ENABLED). Aucun identifiant de
// société lu du formulaire. Retour explicite par état (RetourAction), comme la pré-paie : le client rouvre la page
// courante, ou la semaine concernée, par une navigation native. Entrées bornées sans troncature.
import { redirect } from "next/navigation"
import { prisma } from "@/lib/prisma"
import { HrHoursAccessError, hrHoursAccessMessage, requireHrHoursAdmin, type HrHoursContext } from "@/lib/hr-hours/access"
import * as svc from "@/lib/hr-hours/hr-hours.service"
import { isHrComfortEnabled } from "@/lib/hr-hours/hr-comfort-feature-flag"
import { availabilityByEmployee } from "@/lib/hr-hours/comfort.service"
import { shiftAvailabilityWarning } from "@/lib/hr-hours/comfort.core"
import { legalWarningForShift } from "@/lib/hr-hours/legal-limits.service"
import { fitFlash } from "@/lib/hr-hours/legal-limits.core"
import { avecService, formulaireDe, retour, type RetourAction } from "@/lib/actions/retour-action"

const ID = /^[A-Za-z0-9_-]{1,64}$/
const TOO_LONG = "Saisie trop longue."
/** Valeur texte du champ, sans espaces de bord ; `null` si elle dépasse `max` (refusée, jamais tronquée). */
function champ(f: FormData, k: string, max: number): string | null {
  const v = f.get(k)
  const s = typeof v === "string" ? v.trim() : ""
  return s.length > max ? null : s
}
const reqId = (f: FormData, k: string) => { const v = champ(f, k, 64); return v && ID.test(v) ? v : "" }
type Outcome = { ok: true; okMessage: string; cible?: string } | { ok: false; error: string }

async function run(fn: (ctx: HrHoursContext) => Promise<Outcome>): Promise<RetourAction> {
  let result: Outcome
  try {
    result = await fn(await requireHrHoursAdmin())
  } catch (e) {
    if (e instanceof HrHoursAccessError && e.reason === "UNAUTHENTICATED") redirect("/login")
    if (e instanceof HrHoursAccessError) return retour(false, hrHoursAccessMessage(e.reason))
    console.error("[heures-rh] action en échec", e instanceof Error ? e.name : "erreur")
    return retour(false, "Opération impossible pour le moment.")
  }
  return result.ok ? retour(true, result.okMessage, result.cible) : retour(false, result.error)
}

export async function createContractAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return run(async (ctx) => {
    const type = champ(form, "type", 20), startDate = champ(form, "startDate", 10), endDate = champ(form, "endDate", 10)
    const weeklyHours = champ(form, "weeklyHours", 10), hourlyRate = champ(form, "hourlyRate", 12), monthlyBase = champ(form, "monthlyBase", 14)
    if (type === null || startDate === null || endDate === null || weeklyHours === null || hourlyRate === null || monthlyBase === null) return { ok: false, error: TOO_LONG }
    const r = await svc.createContract(prisma, ctx, reqId(form, "employeeId"), { type, startDate, endDate, weeklyHours, hourlyRate, monthlyBase })
    return r.ok ? { ok: true, okMessage: "Contrat enregistré." } : r
  })
}
/** Lot 7 : correction d'un contrat existant, depuis la page Contrats ou la fiche de l'employé. */
export async function updateContractAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return run(async (ctx) => {
    const type = champ(form, "type", 20), startDate = champ(form, "startDate", 10), endDate = champ(form, "endDate", 10)
    const weeklyHours = champ(form, "weeklyHours", 10), hourlyRate = champ(form, "hourlyRate", 12), monthlyBase = champ(form, "monthlyBase", 14)
    if (type === null || startDate === null || endDate === null || weeklyHours === null || hourlyRate === null || monthlyBase === null) return { ok: false, error: TOO_LONG }
    const r = await svc.updateContract(prisma, ctx, reqId(form, "contractId"), { type, startDate, endDate, weeklyHours, hourlyRate, monthlyBase })
    return r.ok ? { ok: true, okMessage: "Contrat modifié." } : r
  })
}
export async function setContractEndAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return run(async (ctx) => {
    const endDate = champ(form, "endDate", 10)
    if (endDate === null) return { ok: false, error: TOO_LONG }
    const r = await svc.setContractEnd(prisma, ctx, reqId(form, "contractId"), endDate)
    return r.ok ? { ok: true, okMessage: endDate ? "Date de fin enregistrée." : "Date de fin retirée." } : r
  })
}
export async function deleteContractAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return run(async (ctx) => {
    const r = await svc.deleteContract(prisma, ctx, reqId(form, "contractId"))
    return r.ok ? { ok: true, okMessage: "Contrat supprimé." } : r
  })
}

/** Lot 55 : créneau enregistré hors des disponibilités déclarées (lot confort allumé) : avertissement ajouté au message.
 * Lot 56 : de même pour les limites légales (10 h par jour, 11 h de repos, pause, 48 h, 7 jours, repos de 35 h).
 * Lecture seule après l'enregistrement ; si elle échoue, le message reste celui de l'enregistrement réussi. */
async function avecAlerteDisponibilite(ctx: HrHoursContext, placed: svc.PlacedShift, okMessage: string): Promise<string> {
  if (!isHrComfortEnabled()) return okMessage
  try {
    const slots = (await availabilityByEmployee(prisma, ctx.companyId, [placed.employeeId])).get(placed.employeeId) ?? []
    const warning = shiftAvailabilityWarning(slots, placed)
    // Lot 56 : limites légales touchées par ce créneau (mêmes règles que les repères de la semaine).
    const legal = await legalWarningForShift(prisma, ctx.companyId, placed, placed.timeZone)
    // Lot 58 : message tenu sous la limite d'affichage du bandeau.
    return fitFlash([okMessage, warning, legal].filter(Boolean).join(" "))
  } catch {
    return okMessage
  }
}

export async function createShiftAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return avecService(await run(async (ctx) => {
    const day = champ(form, "day", 10), start = champ(form, "start", 5), end = champ(form, "end", 5)
    const breakMinutes = champ(form, "breakMinutes", 3), position = champ(form, "position", 200), note = champ(form, "note", 600)
    if (day === null || start === null || end === null || breakMinutes === null || position === null || note === null) return { ok: false, error: TOO_LONG }
    const r = await svc.createShift(prisma, ctx, reqId(form, "employeeId"), { day, start, end, breakMinutes, position, note })
    return r.ok ? { ok: true, okMessage: await avecAlerteDisponibilite(ctx, r.value.placed, "Créneau ajouté."), cible: `/planning-horaire/semaine/${r.value.monday}` } : r
  }), form)
}
/** Lot 7 : modification d'un créneau existant ; la page rouvre la semaine où il se trouve désormais. */
export async function updateShiftAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return avecService(await run(async (ctx) => {
    const day = champ(form, "day", 10), start = champ(form, "start", 5), end = champ(form, "end", 5)
    const breakMinutes = champ(form, "breakMinutes", 3), position = champ(form, "position", 200), note = champ(form, "note", 600)
    if (day === null || start === null || end === null || breakMinutes === null || position === null || note === null) return { ok: false, error: TOO_LONG }
    const r = await svc.updateShift(prisma, ctx, reqId(form, "shiftId"), { day, start, end, breakMinutes, position, note })
    return r.ok ? { ok: true, okMessage: await avecAlerteDisponibilite(ctx, r.value.placed, "Créneau modifié."), cible: `/planning-horaire/semaine/${r.value.monday}` } : r
  }), form)
}
/** Lot 7 : copie des créneaux d'une semaine vers une autre (en brouillon) ; la page rouvre la semaine d'arrivée. */
export async function copyWeekAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return avecService(await run(async (ctx) => {
    const r = await svc.copyWeek(prisma, ctx, champ(form, "from", 10) ?? "", champ(form, "to", 10) ?? "", { departmentId: reqId(form, "service") || null })
    if (!r.ok) return r
    const { created, skipped } = r.value
    return { ok: true, okMessage: `${created} créneau${created > 1 ? "x" : ""} copié${created > 1 ? "s" : ""} en brouillon${skipped > 0 ? `, ${skipped} laissé${skipped > 1 ? "s" : ""} de côté (absence, salarié inactif ou créneau déjà présent)` : ""}.`, cible: `/planning-horaire/semaine/${r.value.monday}` }
  }), form)
}
export async function deleteShiftAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return avecService(await run(async (ctx) => {
    const r = await svc.deleteShift(prisma, ctx, reqId(form, "shiftId"))
    return r.ok ? { ok: true, okMessage: "Créneau supprimé." } : r
  }), form)
}
export async function publishWeekAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return avecService(await run(async (ctx) => {
    const r = await svc.publishWeek(prisma, ctx, champ(form, "monday", 10) ?? "", { departmentId: reqId(form, "service") || null })
    if (!r.ok) return r
    const { count, notified } = r.value
    return { ok: true, okMessage: `${count} créneau${count > 1 ? "x" : ""} publié${count > 1 ? "s" : ""}. ${notified === 0 ? "Aucun salarié prévenu (pas de compte)." : `${notified} salarié${notified > 1 ? "s" : ""} prévenu${notified > 1 ? "s" : ""}.`}` }
  }), form)
}
