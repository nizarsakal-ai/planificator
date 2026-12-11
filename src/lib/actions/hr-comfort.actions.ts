"use server"
// Heures RH, lot 5 : actions serveur du confort (drapeaux HR_HOURS_ENABLED et HR_COMFORT_ENABLED). Deux autorités :
//  - « responsable » : ADMIN de la société de session (garde des heures RH) — disponibilités de tous, remplacements, échéances ;
//  - « salarié » : la personne connectée, pour SES disponibilités seulement (sa fiche active dans la société de sa session).
// Aucun identifiant de société ni de salarié n'est lu d'un formulaire pour l'autorité « salarié ». Retour explicite (RetourAction).
import { redirect } from "next/navigation"
import { prisma } from "@/lib/prisma"
import { serverNow } from "@/lib/billing/clock"
import { HrHoursAccessError, hrHoursAccessMessage, requireHrHoursAdmin, resolveHrSelf, type HrSelfContext } from "@/lib/hr-hours/access"
import { isHrComfortEnabled } from "@/lib/hr-hours/hr-comfort-feature-flag"
import * as svc from "@/lib/hr-hours/comfort.service"
import { avecService, formulaireDe, retour, type RetourAction } from "@/lib/actions/retour-action"

const ID = /^[A-Za-z0-9_-]{1,64}$/
const TOO_LONG = "Saisie trop longue."
const NO_PROFILE = "Votre compte n'a pas de fiche salarié active dans cette entreprise."
function champ(f: FormData, k: string, max: number): string | null {
  const v = f.get(k)
  const s = typeof v === "string" ? v.trim() : ""
  return s.length > max ? null : s
}
const reqId = (f: FormData, k: string) => { const v = champ(f, k, 64); return v && ID.test(v) ? v : "" }
type Ctx = { companyId: string; userId: string }
type Outcome = { ok: true; okMessage: string; cible?: string } | { ok: false; error: string }

async function run(fn: (ctx: Ctx) => Promise<Outcome>): Promise<RetourAction> {
  let result: Outcome
  try {
    if (!isHrComfortEnabled()) throw new HrHoursAccessError("MODULE_DISABLED")
    result = await fn(await requireHrHoursAdmin())
  } catch (e) {
    if (e instanceof HrHoursAccessError && e.reason === "UNAUTHENTICATED") redirect("/login")
    if (e instanceof HrHoursAccessError) return retour(false, hrHoursAccessMessage(e.reason))
    console.error("[heures-rh] action confort en échec", e instanceof Error ? e.name : "erreur")
    return retour(false, "Opération impossible pour le moment.")
  }
  return result.ok ? retour(true, result.okMessage, result.cible) : retour(false, result.error)
}
async function runSelf(fn: (self: HrSelfContext) => Promise<Outcome>): Promise<RetourAction> {
  let result: Outcome
  try {
    if (!isHrComfortEnabled()) return retour(false, hrHoursAccessMessage("MODULE_DISABLED"))
    const self = await resolveHrSelf()
    if (self === "UNAUTHENTICATED") redirect("/login")
    if (!self) return retour(false, NO_PROFILE)
    result = await fn(self)
  } catch (e) {
    if (e && typeof e === "object" && "digest" in e) throw e
    console.error("[heures-rh] action salarié en échec", e instanceof Error ? e.name : "erreur")
    return retour(false, "Opération impossible pour le moment.")
  }
  return result.ok ? retour(true, result.okMessage) : retour(false, result.error)
}
function slotInput(form: FormData) {
  const weekday = champ(form, "weekday", 1), start = champ(form, "start", 5), end = champ(form, "end", 5)
  return weekday === null || start === null || end === null ? null : { weekday, start, end }
}

// ───────────────────────────── disponibilités ─────────────────────────────

export async function addAvailabilityAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return run(async (ctx) => {
    const input = slotInput(form)
    if (!input) return { ok: false, error: TOO_LONG }
    const r = await svc.addAvailability(prisma, ctx, reqId(form, "employeeId"), input)
    return r.ok ? { ok: true, okMessage: "Disponibilité enregistrée." } : r
  })
}
export async function deleteAvailabilityAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return run(async (ctx) => {
    const r = await svc.deleteAvailability(prisma, ctx, reqId(form, "availabilityId"))
    return r.ok ? { ok: true, okMessage: "Disponibilité retirée." } : r
  })
}
export async function addMyAvailabilityAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return runSelf(async (self) => {
    const input = slotInput(form)
    if (!input) return { ok: false, error: TOO_LONG }
    const r = await svc.addAvailability(prisma, self, self.employeeId, input)
    return r.ok ? { ok: true, okMessage: "Disponibilité enregistrée." } : r
  })
}
export async function deleteMyAvailabilityAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return runSelf(async (self) => {
    const r = await svc.deleteAvailability(prisma, self, reqId(form, "availabilityId"), self.employeeId)
    return r.ok ? { ok: true, okMessage: "Disponibilité retirée." } : r
  })
}

// ───────────────────────────── créneau à remplacer ─────────────────────────────

export async function markShiftToReplaceAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return avecService(await run(async (ctx) => {
    const on = champ(form, "toReplace", 5) === "true"
    const r = await svc.setShiftToReplace(prisma, ctx, reqId(form, "shiftId"), on)
    return r.ok ? { ok: true, okMessage: on ? "Créneau marqué « à remplacer »." : "Remplacement annulé." } : r
  }), form)
}
export async function reassignShiftAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return run(async (ctx) => {
    const r = await svc.reassignShift(prisma, ctx, reqId(form, "shiftId"), reqId(form, "employeeId"))
    return r.ok ? { ok: true, okMessage: "Créneau confié au remplaçant." } : r
  })
}

// Lot 8 : proposition du remplacement au salarié, qui répond lui-même.
export async function proposeShiftAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return run(async (ctx) => {
    const r = await svc.proposeShift(prisma, ctx, reqId(form, "shiftId"), reqId(form, "employeeId"), serverNow())
    return r.ok ? { ok: true, okMessage: "Proposition envoyée : le salarié répondra depuis « Mon planning »." } : r
  })
}
export async function cancelShiftOfferAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return run(async (ctx) => {
    const r = await svc.cancelShiftOffer(prisma, ctx, reqId(form, "offerId"))
    return r.ok ? { ok: true, okMessage: "Proposition retirée." } : r
  })
}
/** Autorité « salarié » : la personne connectée répond à une proposition qui lui est adressée (vérifié dans le service). */
export async function respondShiftOfferAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return runSelf(async (self) => {
    const accept = champ(form, "answer", 10) === "accept"
    const r = await svc.respondToShiftOffer(prisma, self, reqId(form, "offerId"), accept, serverNow())
    return r.ok ? { ok: true, okMessage: accept ? "Créneau accepté : il est maintenant dans vos horaires." : "Proposition refusée." } : r
  })
}

// ───────────────────────────── échéances ─────────────────────────────

export async function createDeadlineAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return run(async (ctx) => {
    const label = champ(form, "label", 120), dueDate = champ(form, "dueDate", 10), note = champ(form, "note", 300)
    if (label === null || dueDate === null || note === null) return { ok: false, error: TOO_LONG }
    const r = await svc.createDeadline(prisma, ctx, reqId(form, "employeeId"), { label, dueDate, note })
    return r.ok ? { ok: true, okMessage: "Échéance enregistrée." } : r
  })
}
export async function setDeadlineDateAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return run(async (ctx) => {
    const r = await svc.setDeadlineDate(prisma, ctx, reqId(form, "deadlineId"), champ(form, "dueDate", 10) ?? "")
    return r.ok ? { ok: true, okMessage: "Date d'échéance modifiée." } : r
  })
}
/** Lot 11 : relie l'échéance à une pièce du coffre des documents RH du salarié, ou la détache (choix vide). */
export async function linkDeadlineDocumentAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return run(async (ctx) => {
    const documentId = champ(form, "documentId", 64)
    if (documentId === null) return { ok: false, error: TOO_LONG }
    const r = await svc.linkDeadlineDocument(prisma, ctx, reqId(form, "deadlineId"), documentId)
    return r.ok ? { ok: true, okMessage: documentId ? "Document relié à l'échéance." : "Document détaché de l'échéance." } : r
  })
}
export async function deleteDeadlineAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return run(async (ctx) => {
    const r = await svc.deleteDeadline(prisma, ctx, reqId(form, "deadlineId"))
    return r.ok ? { ok: true, okMessage: "Échéance supprimée." } : r
  })
}
