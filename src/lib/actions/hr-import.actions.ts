"use server"
// Heures RH, lot 5 : import des salariés depuis un classeur Excel, en deux temps (aperçu puis confirmation). ADMIN de la
// société de session, drapeaux HR_HOURS_ENABLED et HR_COMFORT_ENABLED. L'aperçu ne crée rien. À la confirmation, les
// lignes renvoyées par le navigateur sont entièrement recontrôlées côté serveur : l'aperçu n'est jamais cru sur parole.
// Aucun e-mail n'est envoyé ; le mot de passe initial est un secret aléatoire qui n'est ni affiché ni conservé en clair.
import crypto from "crypto"
import bcrypt from "bcryptjs"
import { redirect } from "next/navigation"
import { revalidatePath } from "next/cache"
import { prisma } from "@/lib/prisma"
import { HrHoursAccessError, hrHoursAccessMessage, requireHrHoursAdmin } from "@/lib/hr-hours/access"
import { isHrComfortEnabled } from "@/lib/hr-hours/hr-comfort-feature-flag"
import { COMFORT_ERRORS, IMPORT_COLUMNS, MAX_IMPORT_BYTES, MAX_IMPORT_ROWS, planImportTeams, validateImportRows, type ImportRow } from "@/lib/hr-hours/comfort.core"
import { readEmployeeWorkbook } from "@/lib/hr-hours/employee-import-xlsx"
import { companyTeams, existingMemberEmails, importEmployees, type ImportOutcome } from "@/lib/hr-hours/comfort.service"

export type ImportState =
  | { step: "initial" }
  | { step: "error"; message: string }
  | { step: "preview"; rows: (ImportRow & { known: boolean; teamNote: string })[]; ready: number }
  | { step: "done"; outcomes: ImportOutcome[]; created: number }

type Ctx = { companyId: string; userId: string }
async function guarded(fn: (ctx: Ctx) => Promise<ImportState>): Promise<ImportState> {
  try {
    if (!isHrComfortEnabled()) throw new HrHoursAccessError("MODULE_DISABLED")
    return await fn(await requireHrHoursAdmin())
  } catch (e) {
    if (e instanceof HrHoursAccessError && e.reason === "UNAUTHENTICATED") redirect("/login")
    if (e instanceof HrHoursAccessError) return { step: "error", message: hrHoursAccessMessage(e.reason) }
    console.error("[heures-rh] import en échec", e instanceof Error ? e.name : "erreur")
    return { step: "error", message: "Opération impossible pour le moment." }
  }
}
const KEYS = IMPORT_COLUMNS.map((c) => c.key)
const HEADER = IMPORT_COLUMNS.map((c) => c.label)

export async function previewEmployeeImportAction(_prev: ImportState, form: FormData): Promise<ImportState> {
  return guarded(async (ctx) => {
    const file = form.get("file")
    if (!(file instanceof File) || file.size === 0) return { step: "error", message: COMFORT_ERRORS.file }
    if (file.size > MAX_IMPORT_BYTES) return { step: "error", message: COMFORT_ERRORS.fileSize }
    const book = await readEmployeeWorkbook(await file.arrayBuffer())
    if (!book) return { step: "error", message: COMFORT_ERRORS.file }
    const checked = validateImportRows(book.header, book.rows)
    if (!checked.ok) return { step: "error", message: checked.error }
    const known = await existingMemberEmails(prisma, ctx.companyId, checked.value.filter((r) => r.errors.length === 0).map((r) => r.email))
    // Lot 17 : rattachement aux équipes, d'après les lignes prêtes seulement (une ligne ignorée ne crée pas d'équipe).
    const teams = planImportTeams(checked.value.filter((r) => r.errors.length === 0 && !known.has(r.email)), await companyTeams(prisma, ctx.companyId))
    const rows = checked.value.map((r) => {
      const teamError = teams.errors.get(r.line)
      return { ...r, errors: teamError ? [...r.errors, teamError] : r.errors, known: known.has(r.email), teamNote: teams.notes.get(r.line) ?? "" }
    })
    return { step: "preview", rows, ready: rows.filter((r) => r.errors.length === 0 && !r.known).length }
  })
}

export async function confirmEmployeeImportAction(_prev: ImportState, form: FormData): Promise<ImportState> {
  return guarded(async (ctx) => {
    const raw = form.get("payload")
    if (typeof raw !== "string" || raw.length > 400_000) return { step: "error", message: COMFORT_ERRORS.payload }
    let parsed: unknown
    try { parsed = JSON.parse(raw) } catch { return { step: "error", message: COMFORT_ERRORS.payload } }
    if (!Array.isArray(parsed) || parsed.length === 0 || parsed.length > MAX_IMPORT_ROWS) return { step: "error", message: COMFORT_ERRORS.payload }
    const lines: string[][] = [], numbers: number[] = []
    for (const item of parsed) {
      if (!item || typeof item !== "object") return { step: "error", message: COMFORT_ERRORS.payload }
      const values = KEYS.map((k) => (item as Record<string, unknown>)[k]), line = (item as Record<string, unknown>).line
      if (values.some((v) => typeof v !== "string" || v.length > 300) || !Number.isInteger(line) || (line as number) < 2 || (line as number) > 5000) return { step: "error", message: COMFORT_ERRORS.payload }
      lines.push(values as string[])
      numbers.push(line as number)
    }
    const checked = validateImportRows(HEADER, lines, (i) => numbers[i])
    if (!checked.ok) return { step: "error", message: checked.error }
    if (checked.value.length !== lines.length) return { step: "error", message: COMFORT_ERRORS.payload }
    // Lot 17 : la règle des équipes est recontrôlée sur l'état présent de la société, puis de nouveau ligne par ligne.
    const known = await existingMemberEmails(prisma, ctx.companyId, checked.value.filter((r) => r.errors.length === 0).map((r) => r.email))
    const teams = planImportTeams(checked.value.filter((r) => r.errors.length === 0 && !known.has(r.email)), await companyTeams(prisma, ctx.companyId))
    for (const r of checked.value) { const e = teams.errors.get(r.line); if (e) r.errors.push(e) }
    const outcomes = await importEmployees(prisma, ctx, checked.value, {
      hashPassword: (password) => bcrypt.hash(password, 12),
      randomPassword: () => `${crypto.randomBytes(24).toString("base64url")}aA1`,
    })
    const created = outcomes.filter((o) => o.status === "CREATED").length
    if (created > 0) revalidatePath("/employes")
    return { step: "done", outcomes, created }
  })
}
