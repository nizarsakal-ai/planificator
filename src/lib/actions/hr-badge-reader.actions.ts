"use server"
// Heures RH, lot 6 : actions des relevés de pointeuse — numéros de badge, puis import en deux temps (aperçu, confirmation).
// ADMIN de la société de session ; drapeaux HR_HOURS_ENABLED, HR_ATTENDANCE_ENABLED et HR_BADGE_READER_ENABLED.
// L'aperçu n'écrit rien. À la confirmation, les lignes renvoyées par le navigateur sont entièrement recontrôlées et
// recalculées côté serveur : l'aperçu n'est jamais cru sur parole.
import { redirect } from "next/navigation"
import { revalidatePath } from "next/cache"
import { prisma } from "@/lib/prisma"
import { HrHoursAccessError, hrHoursAccessMessage, requireHrHoursAdmin } from "@/lib/hr-hours/access"
import { isHrBadgeReaderEnabled } from "@/lib/hr-hours/hr-badge-reader-feature-flag"
import { BADGE_ERRORS, MAX_DEVICE_FILE_BYTES, MAX_DEVICE_LINES, normalizeBadge, parseDeviceText, type DeviceRow, type RejectedLine } from "@/lib/hr-hours/badge-reader.core"
import { parseDay } from "@/lib/hr-hours/hr-hours.core"
import * as svc from "@/lib/hr-hours/badge-reader.service"
import { serverNow } from "@/lib/billing/clock"
import { formulaireDe, retour, type RetourAction } from "@/lib/actions/retour-action"

const ID = /^[A-Za-z0-9_-]{1,64}$/
const UNAVAILABLE = "Opération impossible pour le moment."
type Ctx = { companyId: string; userId: string }
const field = (f: FormData, k: string, max: number) => { const v = f.get(k); const s = typeof v === "string" ? v.trim() : ""; return s.length > max ? "" : s }

async function guard(): Promise<Ctx> {
  if (!isHrBadgeReaderEnabled()) throw new HrHoursAccessError("MODULE_DISABLED")
  return requireHrHoursAdmin()
}
async function run(fn: (ctx: Ctx) => Promise<{ ok: true; okMessage: string } | { ok: false; error: string }>): Promise<RetourAction> {
  let result: { ok: true; okMessage: string } | { ok: false; error: string }
  try { result = await fn(await guard()) } catch (e) {
    if (e instanceof HrHoursAccessError && e.reason === "UNAUTHENTICATED") redirect("/login")
    if (e instanceof HrHoursAccessError) return retour(false, hrHoursAccessMessage(e.reason))
    console.error("[heures-rh] action pointeuse en échec", e instanceof Error ? e.name : "erreur")
    return retour(false, UNAVAILABLE)
  }
  return result.ok ? retour(true, result.okMessage) : retour(false, result.error)
}

export async function setBadgeAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return run(async (ctx) => {
    const employeeId = field(form, "employeeId", 64)
    const r = await svc.setBadge(prisma, ctx, ID.test(employeeId) ? employeeId : "", field(form, "badgeCode", 40))
    return r.ok ? { ok: true, okMessage: `Badge ${r.value} enregistré.` } : r
  })
}
export async function clearBadgeAction(a: RetourAction | FormData, b?: FormData) {
  const form = formulaireDe(a, b)
  return run(async (ctx) => {
    const employeeId = field(form, "employeeId", 64)
    const r = await svc.clearBadge(prisma, ctx, ID.test(employeeId) ? employeeId : "")
    return r.ok ? { ok: true, okMessage: "Badge retiré." } : r
  })
}

const SAMPLE = 300
export type DeviceImportState =
  | { step: "initial" }
  | { step: "error"; message: string }
  | { step: "preview"; counts: svc.DeviceImportReport["counts"]; sample: svc.DeviceLineResult[]; total: number; rejected: RejectedLine[]; rejectedTotal: number; payload: string }
  | { step: "done"; counts: svc.DeviceImportReport["counts"]; sample: svc.DeviceLineResult[]; total: number }

async function guarded(fn: (ctx: Ctx) => Promise<DeviceImportState>): Promise<DeviceImportState> {
  try { return await fn(await guard()) } catch (e) {
    if (e instanceof HrHoursAccessError && e.reason === "UNAUTHENTICATED") redirect("/login")
    if (e instanceof HrHoursAccessError) return { step: "error", message: hrHoursAccessMessage(e.reason) }
    console.error("[heures-rh] import de relevé en échec", e instanceof Error ? e.name : "erreur")
    return { step: "error", message: UNAVAILABLE }
  }
}
/** Les lignes qui posent question d'abord, puis les autres : l'aperçu est borné à 300 lignes. */
const sampleOf = (lines: svc.DeviceLineResult[]) => [...lines.filter((l) => l.status !== "NEW"), ...lines.filter((l) => l.status === "NEW")].slice(0, SAMPLE)

export async function previewDeviceImportAction(_prev: DeviceImportState, form: FormData): Promise<DeviceImportState> {
  return guarded(async (ctx) => {
    const file = form.get("file")
    if (!(file instanceof File) || file.size === 0) return { step: "error", message: BADGE_ERRORS.file }
    if (file.size > MAX_DEVICE_FILE_BYTES) return { step: "error", message: BADGE_ERRORS.fileSize }
    const text = await file.text()
    if (text.includes("\u0000")) return { step: "error", message: BADGE_ERRORS.file }
    const parsed = parseDeviceText(text)
    if (!parsed.ok) return { step: "error", message: parsed.error }
    const report = await svc.processDeviceRows(prisma, ctx, parsed.value.rows, serverNow(), { dryRun: true })
    const fresh = new Set(report.lines.filter((l) => l.status === "NEW").map((l) => l.line))
    const payload = JSON.stringify(parsed.value.rows.filter((r) => fresh.has(r.line)).map((r) => [r.line, r.badge, r.day, r.minute, r.second]))
    return { step: "preview", counts: report.counts, sample: sampleOf(report.lines), total: report.lines.length, rejected: parsed.value.rejected.slice(0, 50), rejectedTotal: parsed.value.rejected.length, payload }
  })
}

export async function confirmDeviceImportAction(_prev: DeviceImportState, form: FormData): Promise<DeviceImportState> {
  return guarded(async (ctx) => {
    const raw = form.get("payload")
    if (typeof raw !== "string" || raw.length > 400_000) return { step: "error", message: BADGE_ERRORS.payload }
    let parsed: unknown
    try { parsed = JSON.parse(raw) } catch { return { step: "error", message: BADGE_ERRORS.payload } }
    if (!Array.isArray(parsed) || parsed.length === 0 || parsed.length > MAX_DEVICE_LINES) return { step: "error", message: BADGE_ERRORS.payload }
    const rows: DeviceRow[] = []
    for (const item of parsed) {
      if (!Array.isArray(item) || item.length !== 5) return { step: "error", message: BADGE_ERRORS.payload }
      const [line, badge, day, minute, second] = item as unknown[]
      const int = (v: unknown, max: number) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= max
      if (!int(line, 1_000_000) || typeof badge !== "string" || normalizeBadge(badge) !== badge || typeof day !== "string" || !parseDay(day) || !int(minute, 1439) || !int(second, 59)) return { step: "error", message: BADGE_ERRORS.payload }
      rows.push({ line: line as number, badge, day, minute: minute as number, second: second as number })
    }
    const report = await svc.processDeviceRows(prisma, ctx, rows, serverNow(), { dryRun: false })
    if (report.counts.NEW > 0) revalidatePath("/planning-horaire/presences")
    return { step: "done", counts: report.counts, sample: sampleOf(report.lines), total: report.lines.length }
  })
}
