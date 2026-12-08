"use server"
// Heures RH, lot 1 : actions serveur (ADMIN de la société de session, drapeau HR_HOURS_ENABLED). Aucun identifiant de
// société lu du formulaire. Retour explicite par état (RetourAction), comme la pré-paie : le client rouvre la page
// courante, ou la semaine concernée, par une navigation native. Entrées bornées sans troncature.
import { redirect } from "next/navigation"
import { prisma } from "@/lib/prisma"
import { HrHoursAccessError, hrHoursAccessMessage, requireHrHoursAdmin, type HrHoursContext } from "@/lib/hr-hours/access"
import * as svc from "@/lib/hr-hours/hr-hours.service"
import { formulaireDe, retour, type RetourAction } from "@/lib/actions/retour-action"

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

export async function createShiftAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return run(async (ctx) => {
    const day = champ(form, "day", 10), start = champ(form, "start", 5), end = champ(form, "end", 5)
    const breakMinutes = champ(form, "breakMinutes", 3), position = champ(form, "position", 200), note = champ(form, "note", 600)
    if (day === null || start === null || end === null || breakMinutes === null || position === null || note === null) return { ok: false, error: TOO_LONG }
    const r = await svc.createShift(prisma, ctx, reqId(form, "employeeId"), { day, start, end, breakMinutes, position, note })
    return r.ok ? { ok: true, okMessage: "Créneau ajouté.", cible: `/planning-horaire/semaine/${r.value.monday}` } : r
  })
}
export async function deleteShiftAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return run(async (ctx) => {
    const r = await svc.deleteShift(prisma, ctx, reqId(form, "shiftId"))
    return r.ok ? { ok: true, okMessage: "Créneau supprimé." } : r
  })
}
export async function publishWeekAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return run(async (ctx) => {
    const r = await svc.publishWeek(prisma, ctx, champ(form, "monday", 10) ?? "")
    return r.ok ? { ok: true, okMessage: `${r.value.count} créneau${r.value.count > 1 ? "x" : ""} publié${r.value.count > 1 ? "s" : ""}.` } : r
  })
}
