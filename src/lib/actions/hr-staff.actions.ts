"use server"
// Heures RH, lot 10 : actions serveur — signature du contrat (responsable puis salarié) et services de l'entreprise.
// Drapeau HR_HOURS_ENABLED. Côté responsable : ADMIN de la société de session. Côté salarié : la fiche ACTIVE de la
// session, jamais un identifiant de salarié ou de société lu du formulaire. Entrées bornées sans troncature.
import { redirect } from "next/navigation"
import { prisma } from "@/lib/prisma"
import { serverNow } from "@/lib/billing/clock"
import { HrHoursAccessError, hrHoursAccessMessage, requireHrHoursAdmin, resolveHrSelf, type HrHoursContext, type HrSelfContext } from "@/lib/hr-hours/access"
import { isHrHoursEnabled } from "@/lib/hr-hours/hr-hours-feature-flag"
import { MAX_SIGNATURE_BODY, STAFF_ERRORS } from "@/lib/hr-hours/staff.core"
import * as svc from "@/lib/hr-hours/staff.service"
import { withMailNote, type AnswerMailKind, type SignatureMailKind, type SignatureMailOutcome } from "@/lib/hr-hours/signature-mail.core"
import { sendAnswerMail, sendSignatureMail } from "@/lib/hr-hours/signature-mail.service"
import { signatureMailDeps } from "@/lib/hr-hours/signature-mail.runtime"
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
type Outcome = { ok: true; okMessage: string } | { ok: false; error: string }

async function run(fn: (ctx: HrHoursContext) => Promise<Outcome>): Promise<RetourAction> {
  let result: Outcome
  try {
    result = await fn(await requireHrHoursAdmin())
  } catch (e) {
    if (e instanceof HrHoursAccessError && e.reason === "UNAUTHENTICATED") redirect("/login")
    if (e instanceof HrHoursAccessError) return retour(false, hrHoursAccessMessage(e.reason))
    console.error("[heures-rh] action personnel en échec", e instanceof Error ? e.name : "erreur")
    return retour(false, "Opération impossible pour le moment.")
  }
  return result.ok ? retour(true, result.okMessage) : retour(false, result.error)
}
async function runSelf(fn: (self: HrSelfContext) => Promise<Outcome>): Promise<RetourAction> {
  let result: Outcome
  try {
    if (!isHrHoursEnabled()) return retour(false, hrHoursAccessMessage("MODULE_DISABLED"))
    const self = await resolveHrSelf()
    if (self === "UNAUTHENTICATED") redirect("/login")
    if (!self) return retour(false, "Votre compte n'a pas de fiche salarié active dans cette entreprise.")
    result = await fn(self)
  } catch (e) {
    if (e && typeof e === "object" && "digest" in e) throw e
    console.error("[heures-rh] action contrat salarié en échec", e instanceof Error ? e.name : "erreur")
    return retour(false, "Opération impossible pour le moment.")
  }
  return result.ok ? retour(true, result.okMessage) : retour(false, result.error)
}

// ───────────────────────────── signature : responsable ─────────────────────────────

/** Lot 30 : e-mail au salarié après la demande ou la relance validée ; jamais bloquant. */
async function mailAfter(ctx: HrHoursContext, signatureId: string, kind: SignatureMailKind): Promise<SignatureMailOutcome> {
  try {
    return await sendSignatureMail(prisma, ctx, signatureId, kind, serverNow(), signatureMailDeps())
  } catch {
    console.error("[heures-rh] e-mail de signature en échec")
    return "FAILED"
  }
}

export async function requestSignatureAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return run(async (ctx) => {
    const kind = champ(form, "kind", 20), title = champ(form, "title", 120), body = champ(form, "body", MAX_SIGNATURE_BODY), dueDate = champ(form, "dueDate", 10)
    if (kind === null) return { ok: false, error: TOO_LONG }
    if (title === null) return { ok: false, error: STAFF_ERRORS.title }
    if (body === null) return { ok: false, error: STAFF_ERRORS.body }
    if (dueDate === null) return { ok: false, error: STAFF_ERRORS.dueDate }
    const r = await svc.requestSignature(prisma, ctx, reqId(form, "contractId"), { kind, title, body, dueDate }, serverNow())
    if (!r.ok) return r
    return { ok: true, okMessage: withMailNote("Demande envoyée : le salarié la trouvera dans « Mon contrat ».", await mailAfter(ctx, r.value.id, "REQUEST")) }
  })
}
export async function withdrawSignatureAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return run(async (ctx) => {
    const r = await svc.withdrawSignature(prisma, ctx, reqId(form, "signatureId"))
    return r.ok ? { ok: true, okMessage: "Demande de signature retirée." } : r
  })
}

/** Lot 28 : relance du salarié pour une demande sans réponse (page des signatures). */
export async function remindSignatureAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return run(async (ctx) => {
    const id = reqId(form, "signatureId")
    const r = await svc.remindSignature(prisma, ctx, id, serverNow())
    if (!r.ok) return r
    return { ok: true, okMessage: withMailNote("Relance envoyée : le salarié a reçu une notification.", await mailAfter(ctx, id, "REMINDER")) }
  })
}

// ───────────────────────────── signature : salarié ─────────────────────────────

/** Lot 31 : e-mail au responsable après la réponse enregistrée ; jamais bloquant, sans effet sur le message du salarié. */
async function answerMailAfter(self: HrSelfContext, signatureId: string, kind: AnswerMailKind): Promise<void> {
  try {
    await sendAnswerMail(prisma, self, signatureId, kind, serverNow(), signatureMailDeps())
  } catch {
    console.error("[heures-rh] e-mail de réponse à une signature en échec")
  }
}

export async function signMyContractAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return runSelf(async (self) => {
    const name = champ(form, "signerName", 120)
    if (name === null) return { ok: false, error: STAFF_ERRORS.name }
    const id = reqId(form, "signatureId")
    const r = await svc.signMine(prisma, self, id, { name, accept: form.get("accept") === "oui" }, serverNow())
    if (!r.ok) return r
    await answerMailAfter(self, id, "SIGNED")
    return { ok: true, okMessage: "Document signé. Votre responsable est prévenu." }
  })
}
export async function declineMyContractAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return runSelf(async (self) => {
    const reason = champ(form, "reason", 300)
    if (reason === null) return { ok: false, error: STAFF_ERRORS.reason }
    const id = reqId(form, "signatureId")
    const r = await svc.declineMine(prisma, self, id, reason, serverNow())
    if (!r.ok) return r
    await answerMailAfter(self, id, "DECLINED")
    return { ok: true, okMessage: "Refus enregistré. Votre responsable est prévenu." }
  })
}

// ───────────────────────────── services ─────────────────────────────

export async function createDepartmentAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return run(async (ctx) => {
    const name = champ(form, "name", 60)
    if (name === null) return { ok: false, error: STAFF_ERRORS.departmentName }
    const r = await svc.createDepartment(prisma, ctx, name)
    return r.ok ? { ok: true, okMessage: "Service créé." } : r
  })
}
export async function renameDepartmentAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return run(async (ctx) => {
    const name = champ(form, "name", 60)
    if (name === null) return { ok: false, error: STAFF_ERRORS.departmentName }
    const r = await svc.renameDepartment(prisma, ctx, reqId(form, "departmentId"), name)
    return r.ok ? { ok: true, okMessage: "Service renommé." } : r
  })
}
export async function deleteDepartmentAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return run(async (ctx) => {
    if (form.get("confirm") !== "oui") return { ok: false, error: "Cochez la case pour confirmer la suppression." }
    const r = await svc.deleteDepartment(prisma, ctx, reqId(form, "departmentId"))
    return r.ok ? { ok: true, okMessage: "Service supprimé. Ses salariés n'ont plus de service." } : r
  })
}
export async function assignDepartmentAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return run(async (ctx) => {
    const r = await svc.assignDepartment(prisma, ctx, reqId(form, "employeeId"), reqId(form, "departmentId"))
    return r.ok ? { ok: true, okMessage: "Service du salarié enregistré." } : r
  })
}
