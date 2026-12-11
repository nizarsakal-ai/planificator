"use server"
// Heures RH, lot 3 : actions serveur du pointage étendu, des tablettes et des présences (drapeaux HR_HOURS_ENABLED et
// HR_ATTENDANCE_ENABLED). Trois familles, trois autorités distinctes :
//  - responsable : ADMIN de la société de session (RetourAction) ;
//  - salarié connecté : sa propre fiche, retrouvée par la session (jamais par un identifiant envoyé) ;
//  - tablette : le jeton du cookie httpOnly posé à l'enregistrement, puis le code personnel du salarié.
// Aucun identifiant de société n'est lu d'un formulaire.
import { cookies } from "next/headers"
import { redirect } from "next/navigation"
import { revalidatePath } from "next/cache"
import { auth } from "@/auth"
import { prisma } from "@/lib/prisma"
import { serverNow } from "@/lib/billing/clock"
import { HrHoursAccessError, hrHoursAccessMessage, requireHrAttendanceScope, requireHrHoursAdmin, type HrHoursContext } from "@/lib/hr-hours/access"
import { isHrAttendanceEnabled } from "@/lib/hr-hours/hr-attendance-feature-flag"
import { ATTENDANCE_ERRORS, DIRECTION_LABEL, validPosition, type PunchDirection } from "@/lib/hr-hours/attendance.core"
import * as svc from "@/lib/hr-hours/attendance.service"
import { KIOSK_COOKIE, KIOSK_COOKIE_MAX_AGE } from "@/lib/hr-hours/kiosk-cookie"
import { formulaireDe, retour, type RetourAction } from "@/lib/actions/retour-action"

const ID = /^[A-Za-z0-9_-]{1,64}$/
const TOO_LONG = "Saisie trop longue."
function champ(f: FormData, k: string, max: number): string | null {
  const v = f.get(k)
  const s = typeof v === "string" ? v.trim() : ""
  return s.length > max ? null : s
}
const id = (v: string) => (ID.test(v) ? v : "")
type Outcome = { ok: true; okMessage: string } | { ok: false; error: string }

type Guard = "ADMIN" | "ATTENDANCE"
/** `ATTENDANCE` (lot 7) : administrateur, ou chef d'équipe limité à son équipe (`scope` transmis au service, qui refuse le reste). */
async function guarded(guard: Guard): Promise<svc.AttendanceCtx> {
  if (guard === "ADMIN") { const c: HrHoursContext = await requireHrHoursAdmin(); return { companyId: c.companyId, userId: c.userId } }
  const s = await requireHrAttendanceScope()
  return { companyId: s.companyId, userId: s.userId, scope: s.team }
}
const runAttendance = (fn: (ctx: svc.AttendanceCtx) => Promise<Outcome>) => run(fn, "ATTENDANCE")
async function run(fn: (ctx: svc.AttendanceCtx) => Promise<Outcome>, guard: Guard = "ADMIN"): Promise<RetourAction> {
  let result: Outcome
  try {
    if (!isHrAttendanceEnabled()) throw new HrHoursAccessError("MODULE_DISABLED")
    result = await fn(await guarded(guard))
  } catch (e) {
    if (e instanceof HrHoursAccessError && e.reason === "UNAUTHENTICATED") redirect("/login")
    if (e instanceof HrHoursAccessError) return retour(false, hrHoursAccessMessage(e.reason))
    console.error("[heures-rh] action présences en échec", e instanceof Error ? e.name : "erreur")
    return retour(false, "Opération impossible pour le moment.")
  }
  return result.ok ? retour(true, result.okMessage) : retour(false, result.error)
}

// ───────────────────────────── responsable : tablettes et codes ─────────────────────────────

/** Enregistre l'appareil sur lequel le responsable est connecté : le jeton part dans un cookie httpOnly de CET appareil
 * et n'est jamais affiché. */
export async function registerKioskAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return run(async (ctx) => {
    const name = champ(form, "name", 80)
    if (name === null) return { ok: false, error: TOO_LONG }
    const r = await svc.registerKiosk(prisma, ctx, name)
    if (!r.ok) return r
    ;(await cookies()).set(KIOSK_COOKIE, r.value.token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict", path: "/", maxAge: KIOSK_COOKIE_MAX_AGE })
    return { ok: true, okMessage: "Cet appareil est enregistré comme tablette de pointage. Déconnectez-vous, puis ouvrez la page « /tablette »." }
  })
}
export async function revokeKioskAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return run(async (ctx) => {
    const r = await svc.revokeKiosk(prisma, ctx, id(champ(form, "kioskId", 64) ?? ""), serverNow())
    return r.ok ? { ok: true, okMessage: "Tablette retirée : elle ne peut plus enregistrer de badgeage." } : r
  })
}
export async function setKioskPinAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return run(async (ctx) => {
    const employeeId = champ(form, "employeeId", 64), pin = champ(form, "pin", 6)
    if (employeeId === null || pin === null) return { ok: false, error: ATTENDANCE_ERRORS.pin }
    const r = await svc.setPin(prisma, ctx, id(employeeId), pin)
    return r.ok ? { ok: true, okMessage: "Code de pointage enregistré. Transmettez-le au salarié en main propre." } : r
  })
}
export async function clearKioskPinAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return run(async (ctx) => {
    const r = await svc.clearPin(prisma, ctx, id(champ(form, "employeeId", 64) ?? ""))
    return r.ok ? { ok: true, okMessage: "Code de pointage retiré." } : r
  })
}

// ───────────────────────────── responsable : corrections et validation ─────────────────────────────

export async function addManualPunchAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return runAttendance(async (ctx) => {
    const employeeId = champ(form, "employeeId", 64), day = champ(form, "day", 10), time = champ(form, "time", 5), direction = champ(form, "direction", 3), reason = champ(form, "reason", 300)
    if (employeeId === null || day === null || time === null || direction === null || reason === null) return { ok: false, error: TOO_LONG }
    const r = await svc.addManualPunch(prisma, ctx, id(employeeId), { day, time, direction, reason, nextDay: form.get("nextDay") === "oui" }, serverNow())
    return r.ok ? { ok: true, okMessage: "Badgeage ajouté." } : r
  })
}
export async function voidPunchAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return runAttendance(async (ctx) => {
    const punchId = champ(form, "punchId", 64), reason = champ(form, "reason", 300)
    if (punchId === null || reason === null) return { ok: false, error: TOO_LONG }
    const r = await svc.voidPunch(prisma, ctx, id(punchId), reason, serverNow())
    return r.ok ? { ok: true, okMessage: "Badgeage annulé." } : r
  })
}
export async function validateAttendanceAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return runAttendance(async (ctx) => {
    const employeeId = champ(form, "employeeId", 64), day = champ(form, "day", 10), status = champ(form, "status", 10), note = champ(form, "note", 300)
    if (employeeId === null || day === null || status === null || note === null) return { ok: false, error: TOO_LONG }
    const r = await svc.validateAttendance(prisma, ctx, id(employeeId), { day, status, note }, serverNow())
    return r.ok ? { ok: true, okMessage: "Présence validée." } : r
  })
}
export async function validateAllAttendanceAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return runAttendance(async (ctx) => {
    const r = await svc.validateAllReady(prisma, ctx, champ(form, "day", 10) ?? "", serverNow())
    if (!r.ok) return r
    const { validated, left } = r.value
    return { ok: true, okMessage: `${validated} présence${validated > 1 ? "s" : ""} validée${validated > 1 ? "s" : ""}${left > 0 ? ` ; ${left} à corriger avant validation` : ""}.` }
  })
}
export async function unvalidateAttendanceAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return runAttendance(async (ctx) => {
    const r = await svc.unvalidateAttendance(prisma, ctx, id(champ(form, "employeeId", 64) ?? ""), champ(form, "day", 10) ?? "")
    return r.ok ? { ok: true, okMessage: "Validation annulée : la journée peut être corrigée." } : r
  })
}

// ───────────────────────────── salarié connecté : téléphone ─────────────────────────────

export type PunchReply = { ok: true; direction: PunchDirection; time: string; message: string } | { ok: false; error: string }
const reply = (direction: PunchDirection, time: string): PunchReply => ({ ok: true, direction, time, message: `${DIRECTION_LABEL[direction]} enregistrée à ${time}.` })

/** Badgeage du salarié connecté. Le sens (arrivée ou départ) est décidé par le serveur. */
export async function punchFromPhoneAction(lat: unknown, lng: unknown, worksiteId?: unknown): Promise<PunchReply> {
  if (!isHrAttendanceEnabled()) return { ok: false, error: "Fonction désactivée." }
  const session = await auth()
  if (!session?.user?.id || !session.user.companyId) return { ok: false, error: "Session expirée. Reconnectez-vous." }
  const position = validPosition(lat, lng)
  if (!position) return { ok: false, error: ATTENDANCE_ERRORS.position }
  try {
    const employee = await prisma.employee.findFirst({ where: { userId: session.user.id, companyId: session.user.companyId, active: true }, select: { id: true } })
    if (!employee) return { ok: false, error: "Profil employé introuvable." }
    const r = await svc.punchFromPhone(prisma, { companyId: session.user.companyId, employeeId: employee.id, position, worksiteId: typeof worksiteId === "string" && ID.test(worksiteId) ? worksiteId : null }, serverNow())
    if (!r.ok) return r
    revalidatePath("/pointage")
    revalidatePath("/pointages")
    return reply(r.value.direction, r.value.time)
  } catch (e) {
    console.error("[heures-rh] badgeage téléphone en échec", e instanceof Error ? e.name : "erreur")
    return { ok: false, error: "Badgeage impossible pour le moment." }
  }
}

// ───────────────────────────── tablette ─────────────────────────────

/** Badgeage sur la tablette : jeton de l'appareil (cookie) + code personnel. Aucune session n'est lue. */
export async function kioskPunchAction(employeeId: unknown, pin: unknown): Promise<(PunchReply & { ok: true; label: string }) | { ok: false; error: string }> {
  if (!isHrAttendanceEnabled()) return { ok: false, error: "Fonction désactivée." }
  if (typeof employeeId !== "string" || !ID.test(employeeId) || typeof pin !== "string" || pin.length > 6) return { ok: false, error: ATTENDANCE_ERRORS.wrongPin }
  try {
    const now = serverNow()
    const kiosk = await svc.kioskFromToken(prisma, (await cookies()).get(KIOSK_COOKIE)?.value, now)
    if (!kiosk) return { ok: false, error: ATTENDANCE_ERRORS.kiosk }
    const r = await svc.punchFromKiosk(prisma, kiosk, employeeId, pin, now)
    if (!r.ok) return r
    return { ...(reply(r.value.direction, r.value.time) as PunchReply & { ok: true }), label: r.value.label }
  } catch (e) {
    console.error("[heures-rh] badgeage tablette en échec", e instanceof Error ? e.name : "erreur")
    return { ok: false, error: "Badgeage impossible pour le moment." }
  }
}
