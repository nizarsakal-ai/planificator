/**
 * Heures RH, lot 5 : règles pures du confort (aucune base, aucune session) — disponibilités déclarées, classement des
 * remplaçants possibles, échéances et seuils de rappel, contrôle des lignes d'un import de salariés.
 * Heures en minutes entières depuis minuit, dans le fuseau de la société ; jours civils en « AAAA-MM-JJ ».
 */
import { CONTRACT_TYPES, DAY_MS, parseDay, parseTime, planContract, type ContractType, type Plan } from "@/lib/hr-hours/hr-hours.core"

export const COMFORT_ERRORS = {
  employee: "Salarié introuvable ou inactif.",
  weekday: "Jour de la semaine invalide.",
  range: "Plage horaire invalide : l'heure de fin doit suivre l'heure de début.",
  overlap: "Cette plage en recoupe une autre déjà déclarée ce jour-là.",
  tooMany: "Trop de plages déclarées pour ce salarié.",
  availability: "Plage introuvable.",
  shift: "Créneau introuvable.",
  notToReplace: "Ce créneau n'est pas marqué « à remplacer ».",
  sameEmployee: "Ce salarié tient déjà ce créneau.",
  absent: "Ce salarié est absent ce jour-là.",
  busy: "Ce salarié a déjà un créneau sur ces heures.",
  alreadyOffered: "Ce créneau est déjà proposé à ce salarié : sa réponse est attendue.",
  offer: "Proposition introuvable ou déjà traitée.",
  offerGone: "Ce créneau n'est plus à remplacer : la proposition n'est plus valable.",
  started: "Ce créneau a déjà commencé.",
  label: "Indiquez ce qui arrive à échéance (120 caractères au plus).",
  dueDate: "Date d'échéance invalide.",
  note: "Remarque trop longue (300 caractères au plus).",
  deadline: "Échéance introuvable.",
  deadlineDocument: "Ce document n'est pas dans le dossier de ce salarié.",
  file: "Fichier illisible : envoyez un classeur Excel (.xlsx).",
  fileSize: "Fichier trop lourd (1 Mo au plus).",
  empty: "Le fichier ne contient aucune ligne de salarié.",
  tooManyRows: "Trop de lignes : 200 salariés au plus par import.",
  payload: "Aperçu périmé : renvoyez le fichier.",
} as const

const fail = (error: string): { ok: false; error: string } => ({ ok: false, error })

// ───────────────────────────── disponibilités ─────────────────────────────

export const WEEKDAY_LABEL = ["", "Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"] as const
export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const
export const MAX_SLOTS_PER_EMPLOYEE = 28
export interface Slot { weekday: number; startMinute: number; endMinute: number }

/** Jour de semaine d'un jour civil (minuit UTC) : 1 = lundi … 7 = dimanche. */
export const weekdayOf = (day: Date) => ((day.getUTCDay() + 6) % 7) + 1

/** Saisie d'une plage. Une fin à « 00:00 » veut dire minuit, fin de journée. */
export function planAvailability(input: { weekday: string; start: string; end: string }): Plan<Slot> {
  const weekday = /^[1-7]$/.test(input.weekday) ? Number(input.weekday) : 0
  if (!weekday) return fail(COMFORT_ERRORS.weekday)
  const startMinute = parseTime(input.start), rawEnd = parseTime(input.end)
  if (startMinute === null || rawEnd === null) return fail(COMFORT_ERRORS.range)
  const endMinute = rawEnd === 0 ? 1440 : rawEnd
  if (endMinute <= startMinute) return fail(COMFORT_ERRORS.range)
  return { ok: true, value: { weekday, startMinute, endMinute } }
}

export const slotsOverlap = (a: Slot, b: Slot) => a.weekday === b.weekday && a.startMinute < b.endMinute && b.startMinute < a.endMinute

/** Vrai si l'intervalle [from, to[ d'un même jour est entièrement couvert par les plages de ce jour (plages jointives admises). */
function dayCovered(slots: readonly Slot[], weekday: number, from: number, to: number): boolean {
  if (to <= from) return true
  let reached = from
  for (const s of slots.filter((x) => x.weekday === weekday).sort((a, b) => a.startMinute - b.startMinute)) {
    if (s.startMinute > reached) break
    reached = Math.max(reached, s.endMinute)
    if (reached >= to) return true
  }
  return false
}
/** Vrai si un créneau de `lengthMinutes` commençant à `startMinute` le jour `weekday` tient dans les plages déclarées
 * (un créneau de nuit déborde sur le lendemain : les deux jours doivent être couverts). */
export function coversShift(slots: readonly Slot[], weekday: number, startMinute: number, lengthMinutes: number): boolean {
  let day = weekday, from = startMinute, left = lengthMinutes
  for (let i = 0; i < 3 && left > 0; i++) {
    const to = Math.min(1440, from + left)
    if (!dayCovered(slots, day, from, to)) return false
    left -= to - from
    day = (day % 7) + 1
    from = 0
  }
  return left <= 0
}

/**
 * Lot 33 : créneau du planning placé en dehors des disponibilités déclarées par le salarié (cas limite F03 de la recon).
 * Information seule. Un salarié qui n'a rien déclaré n'est jamais signalé ; jour civil « AAAA-MM-JJ » de la société.
 */
export function outsideAvailability(slots: readonly Slot[], day: string, startMinute: number, lengthMinutes: number): boolean {
  if (slots.length === 0 || lengthMinutes <= 0) return false
  const d = new Date(`${day}T00:00:00Z`)
  if (Number.isNaN(d.getTime())) return false
  return !coversShift(slots, weekdayOf(d), startMinute, lengthMinutes)
}
/** Lot 55 : même règle, dite dès l'enregistrement du créneau (ajout ou modification) ; information seule, rien n'est refusé. */
export const OUTSIDE_AVAILABILITY_WARNING = "Attention : ce créneau sort des disponibilités déclarées par le salarié."
export function shiftAvailabilityWarning(slots: readonly Slot[], placed: { day: string; startMinute: number; lengthMinutes: number }): string | null {
  return outsideAvailability(slots, placed.day, placed.startMinute, placed.lengthMinutes) ? OUTSIDE_AVAILABILITY_WARNING : null
}
export const outsideLabel = (n: number) => `${n} créneau${n > 1 ? "x" : ""} placé${n > 1 ? "s" : ""} en dehors des disponibilités déclarées par le salarié cette semaine.`

// ───────────────────────────── remplaçants ─────────────────────────────

export type AvailabilityStatus = "COVERS" | "NONE_DECLARED" | "NOT_COVERING"
export const AVAILABILITY_LABEL: Record<AvailabilityStatus, string> = {
  COVERS: "Disponible selon sa déclaration",
  NONE_DECLARED: "Aucune disponibilité déclarée",
  NOT_COVERING: "Hors de ses disponibilités déclarées",
}
export interface ReplacementShift { employeeId: string; weekday: number; startMinute: number; lengthMinutes: number; workMinutes: number }
export interface ReplacementCandidate {
  id: string; name: string
  /** Absence validée le jour du créneau. */
  absent: boolean
  /** Déjà un créneau qui recoupe celui-ci. */
  busy: boolean
  slots: readonly Slot[]
  /** Durée hebdomadaire du contrat en vigueur ; `null` sans contrat. */
  weeklyMinutes: number | null
  /** Minutes déjà prévues la semaine du créneau. */
  plannedMinutes: number
}
export interface Suggestion { id: string; name: string; availability: AvailabilityStatus; remainingMinutes: number | null; overContract: boolean }

const ORDER: Record<AvailabilityStatus, number> = { COVERS: 0, NONE_DECLARED: 1, NOT_COVERING: 2 }
/**
 * Salariés à qui confier le créneau, du plus indiqué au moins indiqué. Écartés : le titulaire, les absents, ceux qui ont
 * déjà un créneau sur ces heures. Classement : disponibilité déclarée d'abord, puis ceux qui restent dans la durée de leur
 * contrat (le plus d'heures restantes en premier), puis le nom. Une suggestion, jamais une décision.
 */
export function rankReplacements(shift: ReplacementShift, candidates: readonly ReplacementCandidate[]): Suggestion[] {
  return candidates
    .filter((c) => c.id !== shift.employeeId && !c.absent && !c.busy)
    .map((c): Suggestion => {
      const availability: AvailabilityStatus = c.slots.length === 0 ? "NONE_DECLARED" : coversShift(c.slots, shift.weekday, shift.startMinute, shift.lengthMinutes) ? "COVERS" : "NOT_COVERING"
      const remainingMinutes = c.weeklyMinutes === null ? null : c.weeklyMinutes - c.plannedMinutes - shift.workMinutes
      return { id: c.id, name: c.name, availability, remainingMinutes, overContract: remainingMinutes !== null && remainingMinutes < 0 }
    })
    .sort((a, b) =>
      ORDER[a.availability] - ORDER[b.availability]
      || Number(a.overContract) - Number(b.overContract)
      || Number(a.remainingMinutes === null) - Number(b.remainingMinutes === null)
      || (b.remainingMinutes ?? 0) - (a.remainingMinutes ?? 0)
      || a.name.localeCompare(b.name, "fr"))
}

// ───────────────────────────── échéances ─────────────────────────────

export const DEADLINE_THRESHOLDS = [30, 7, 0] as const
export type DeadlineThreshold = (typeof DEADLINE_THRESHOLDS)[number]
export interface DeadlineDraft { label: string; dueDate: Date; note: string | null }

export function planDeadline(input: { label: string; dueDate: string; note: string }): Plan<DeadlineDraft> {
  const label = input.label.trim(), note = input.note.trim()
  if (label.length < 1 || label.length > 120) return fail(COMFORT_ERRORS.label)
  if (note.length > 300) return fail(COMFORT_ERRORS.note)
  const dueDate = parseDay(input.dueDate)
  if (!dueDate) return fail(COMFORT_ERRORS.dueDate)
  return { ok: true, value: { label, dueDate, note: note || null } }
}
/** Jours civils restants avant l'échéance (négatif : dépassée). */
export const remainingDays = (today: Date, dueDate: Date) => Math.round((dueDate.getTime() - today.getTime()) / DAY_MS)
/** Seuil de rappel atteint : 0 si l'échéance est atteinte ou dépassée, 7 ou 30 jours avant ; `null` au-delà de 30 jours. */
export function dueThreshold(remaining: number): DeadlineThreshold | null {
  return remaining <= 0 ? 0 : remaining <= 7 ? 7 : remaining <= 30 ? 30 : null
}
export type DeadlineState = "EXPIRED" | "SOON" | "OK"
export const deadlineState = (remaining: number): DeadlineState => (remaining < 0 ? "EXPIRED" : remaining <= 30 ? "SOON" : "OK")
export function remainingLabel(remaining: number): string {
  if (remaining === 0) return "Aujourd'hui"
  if (remaining < 0) return `Dépassée depuis ${-remaining} jour${remaining < -1 ? "s" : ""}`
  return `Dans ${remaining} jour${remaining > 1 ? "s" : ""}`
}
export function reminderTexts(threshold: DeadlineThreshold, remaining: number, employee: string, label: string, dueDate: string): { title: string; message: string } {
  const title = threshold === 0 ? `Échéance atteinte — ${employee}` : `Échéance dans ${remaining} jour${remaining > 1 ? "s" : ""} — ${employee}`
  return { title, message: `${label} : ${dueDate.slice(8, 10)}/${dueDate.slice(5, 7)}/${dueDate.slice(0, 4)}` }
}
/** Lot 11 — états d'une pièce du coffre qu'une échéance peut suivre (les mêmes que ceux qui se téléchargent). */
export const LINKABLE_DOCUMENT_STATUSES = ["RECEIVED", "READY", "REVIEWED", "PUBLISHED"] as const
const escapeHtml = (v: string) => v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string)
/**
 * Lot 11 — courrier du rappel pour un administrateur. Même contenu que la notification, plus le titre de la pièce suivie
 * quand il y en a une ; aucune autre donnée du salarié. Tout texte saisi est échappé.
 */
export function reminderEmail(texts: { title: string; message: string }, documentTitle: string | null, appUrl: string): { subject: string; html: string } {
  const link = `${appUrl.replace(/\/+$/, "")}/planning-horaire/echeances`
  return {
    subject: texts.title,
    html: `<div style="font-family:sans-serif;max-width:500px;margin:0 auto;padding:32px;">
      <h2 style="color:#0f172a;margin-bottom:8px;">${escapeHtml(texts.title)}</h2>
      <p style="color:#475569;line-height:1.6;">${escapeHtml(texts.message)}${documentTitle ? `<br>Document suivi : ${escapeHtml(documentTitle)}` : ""}</p>
      <p style="margin-top:24px;"><a href="${escapeHtml(link)}" style="color:#1d4ed8;">Ouvrir les échéances</a></p>
      <p style="color:#94a3b8;font-size:11px;margin-top:24px;">Rappel automatique envoyé aux administrateurs de votre société.</p>
    </div>`,
  }
}

// ───────────────────────────── import des salariés ─────────────────────────────

export const MAX_IMPORT_ROWS = 200
export const MAX_IMPORT_BYTES = 1_000_000
export const IMPORT_COLUMNS = [
  { key: "firstName", label: "Prénom", required: true, aliases: ["prenom", "first name", "firstname"] },
  { key: "lastName", label: "Nom", required: true, aliases: ["nom", "nom de famille", "last name", "lastname"] },
  { key: "email", label: "E-mail", required: true, aliases: ["e-mail", "email", "mail", "adresse e-mail", "adresse email", "courriel"] },
  { key: "jobTitle", label: "Poste", required: false, aliases: ["poste", "fonction", "metier", "emploi"] },
  { key: "phone", label: "Téléphone", required: false, aliases: ["telephone", "tel", "portable", "mobile", "phone"] },
  { key: "hiredAt", label: "Date d'embauche", required: false, aliases: ["date d'embauche", "date embauche", "embauche", "date d'entree", "entree"] },
  // Lot 12 — contrat facultatif, créé avec la fiche ; il commence à la date d'embauche.
  { key: "contractType", label: "Type de contrat", required: false, aliases: ["type de contrat", "contrat", "type contrat"] },
  { key: "weeklyHours", label: "Heures par semaine", required: false, aliases: ["heures par semaine", "heures hebdo", "heures hebdomadaires", "duree hebdomadaire", "heures / semaine"] },
  { key: "contractEnd", label: "Fin de contrat", required: false, aliases: ["fin de contrat", "date de fin", "fin du contrat", "date de fin de contrat"] },
  { key: "hourlyRate", label: "Taux horaire", required: false, aliases: ["taux horaire", "taux horaire brut", "taux"] },
  // Lot 17 — équipe facultative : le salarié rejoint une équipe qui existe, ou crée la sienne s'il en est le chef.
  { key: "team", label: "Équipe", required: false, aliases: ["equipe", "nom de l'equipe", "nom equipe"] },
  { key: "teamLead", label: "Chef de l'équipe", required: false, aliases: ["chef de l'equipe", "chef d'equipe", "chef equipe"] },
] as const
export type ImportKey = (typeof IMPORT_COLUMNS)[number]["key"]
/** `contractType` vide = pas de contrat à créer ; sinon un code de contrat, avec `weeklyHours`, `contractEnd` (« AAAA-MM-JJ » ou vide) et `hourlyRate` déjà contrôlés.
 * `team` vide = aucune équipe ; `teamLead` vaut « oui » (le salarié crée l'équipe et la dirige) ou est vide (il la rejoint). */
export interface ImportRow { line: number; firstName: string; lastName: string; email: string; jobTitle: string; phone: string; hiredAt: string; contractType: ContractType | ""; weeklyHours: string; contractEnd: string; hourlyRate: string; team: string; teamLead: "oui" | ""; errors: string[] }

const YES = new Set(["oui", "o", "x", "1", "vrai", "yes", "chef"]), NO = new Set(["", "non", "n", "0", "faux", "no"])
/** « oui », « x », « 1 »… → « oui » ; vide, « non », « 0 »… → « » ; `null` si la valeur n'est ni l'un ni l'autre. */
export function parseTeamLead(input: string): "oui" | "" | null {
  const v = normalizeHeader(input)
  return YES.has(v) ? "oui" : NO.has(v) ? "" : null
}
/** Nom d'équipe comparable (mêmes règles que les titres de colonnes : casse, accents et espaces ignorés). */
export const teamKey = (name: string) => normalizeHeader(name)

export interface ExistingTeam { name: string; active: boolean }
/**
 * Lot 17 : rattachement aux équipes des lignes prêtes (sans erreur et absentes de l'entreprise), d'après les équipes de la
 * société. Une équipe qui existe se rejoint ; son chef ne change jamais par import. Une équipe absente doit être créée par
 * la ligne de son chef, dans ce même fichier ; une seule ligne peut la diriger. Rien n'est modifié : chaque ligne reçoit soit
 * une erreur (elle sera ignorée), soit une note qui dit ce qui sera fait.
 */
export function planImportTeams(rows: readonly Pick<ImportRow, "line" | "team" | "teamLead">[], existing: readonly ExistingTeam[]): { errors: Map<number, string>; notes: Map<number, string> } {
  const errors = new Map<number, string>(), notes = new Map<number, string>()
  const known = new Map<string, ExistingTeam[]>()
  for (const t of existing) known.set(teamKey(t.name), [...(known.get(teamKey(t.name)) ?? []), t])
  const leaders = new Map<string, number>()
  for (const r of rows) {
    if (!r.team) continue
    const key = teamKey(r.team), found = known.get(key) ?? []
    if (found.length > 1) { errors.set(r.line, `Équipe : plusieurs équipes s'appellent « ${r.team} » ; renommez-les depuis Équipes`); continue }
    if (found.length === 1 && !found[0].active) { errors.set(r.line, `Équipe : « ${found[0].name} » est archivée ; réactivez-la depuis Équipes`); continue }
    if (found.length === 1) {
      if (r.teamLead) errors.set(r.line, `Équipe : « ${found[0].name} » a déjà un chef ; il se change depuis Équipes`)
      else notes.set(r.line, `Rejoint l'équipe « ${found[0].name} »`)
      continue
    }
    if (!r.teamLead) continue
    const before = leaders.get(key)
    if (before !== undefined) { errors.set(r.line, `Équipe : « ${r.team} » est déjà dirigée par la ligne ${before}`); continue }
    leaders.set(key, r.line)
    notes.set(r.line, `Crée l'équipe « ${r.team} » et la dirige`)
  }
  for (const r of rows) {
    if (!r.team || r.teamLead || errors.has(r.line) || notes.has(r.line)) continue
    const lead = leaders.get(teamKey(r.team))
    if (lead === undefined) errors.set(r.line, `Équipe : « ${r.team} » n'existe pas ; créez-la depuis Équipes ou indiquez son chef dans le fichier`)
    else notes.set(r.line, `Rejoint l'équipe « ${r.team} » (créée par la ligne ${lead})`)
  }
  return { errors, notes }
}

const CONTRACT_WORDS: Record<string, ContractType> = { cdi: "CDI", cdd: "CDD", apprentissage: "APPRENTICESHIP", apprenti: "APPRENTICESHIP", alternance: "APPRENTICESHIP", apprenticeship: "APPRENTICESHIP", interim: "INTERIM", interimaire: "INTERIM", autre: "OTHER", other: "OTHER" }
/** « CDI », « cdd », « Intérim », « Apprentissage », « Autre » (ou le code) → code de contrat ; `null` si inconnu. */
export function parseContractType(input: string): ContractType | null {
  const word = normalizeHeader(input)
  return CONTRACT_WORDS[word] ?? ((CONTRACT_TYPES as readonly string[]).includes(input.trim()) ? (input.trim() as ContractType) : null)
}

/** En-tête comparable : minuscules, sans accents, apostrophes et espaces normalisés. */
export const normalizeHeader = (v: string) => v.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[’`]/g, "'").replace(/\s+/g, " ").replace(/\s*\*$/, "").trim()

/** Position de chaque colonne connue dans la ligne d'en-tête ; erreur si une colonne obligatoire manque. */
export function mapImportHeader(header: readonly string[]): Plan<Record<ImportKey, number>> {
  const seen = header.map(normalizeHeader)
  const map = {} as Record<ImportKey, number>
  const missing: string[] = []
  for (const c of IMPORT_COLUMNS) {
    map[c.key] = seen.findIndex((h) => (c.aliases as readonly string[]).includes(h))
    if (c.required && map[c.key] < 0) missing.push(c.label)
  }
  return missing.length ? fail(`Colonne${missing.length > 1 ? "s" : ""} manquante${missing.length > 1 ? "s" : ""} : ${missing.join(", ")}. La première ligne du fichier doit porter les titres des colonnes.`) : { ok: true, value: map }
}

const EMAIL = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;.]{2,}$/
/** « AAAA-MM-JJ » ou « JJ/MM/AAAA » → « AAAA-MM-JJ » ; chaîne vide si vide ; `null` si invalide. */
export function parseImportDate(input: string): string | null {
  const s = input.trim()
  if (!s) return ""
  const fr = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s)
  const iso = fr ? `${fr[3]}-${fr[2].padStart(2, "0")}-${fr[1].padStart(2, "0")}` : s.slice(0, 10)
  return parseDay(iso) ? iso : null
}

/** Contrôle chaque ligne (les lignes entièrement vides sont ignorées). Aucune ligne n'est corrigée en silence.
 * `lineOf` donne le numéro de ligne du fichier d'origine (par défaut : la ligne 1 est l'en-tête). */
export function validateImportRows(header: readonly string[], rows: readonly (readonly string[])[], lineOf: (index: number) => number = (i) => i + 2): Plan<ImportRow[]> {
  const map = mapImportHeader(header)
  if (!map.ok) return map
  const cell = (r: readonly string[], k: ImportKey) => (map.value[k] < 0 ? "" : (r[map.value[k]] ?? "").replace(/\s+/g, " ").trim())
  const out: ImportRow[] = []
  rows.forEach((r, i) => {
    if (r.every((v) => !(v ?? "").trim())) return
    const row: ImportRow = { line: lineOf(i), firstName: cell(r, "firstName"), lastName: cell(r, "lastName"), email: cell(r, "email").toLowerCase(), jobTitle: cell(r, "jobTitle"), phone: cell(r, "phone"), hiredAt: "", contractType: "", weeklyHours: "", contractEnd: "", hourlyRate: "", team: cell(r, "team"), teamLead: "", errors: [] }
    if (!row.firstName) row.errors.push("Prénom manquant")
    else if (row.firstName.length > 50) row.errors.push("Prénom trop long (50 caractères au plus)")
    if (!row.lastName) row.errors.push("Nom manquant")
    else if (row.lastName.length > 50) row.errors.push("Nom trop long (50 caractères au plus)")
    if (!row.email) row.errors.push("E-mail manquant")
    else if (row.email.length > 190 || !EMAIL.test(row.email)) row.errors.push("E-mail invalide")
    if (row.jobTitle.length > 100) row.errors.push("Poste trop long (100 caractères au plus)")
    if (row.phone.length > 30) row.errors.push("Téléphone trop long (30 caractères au plus)")
    const hired = parseImportDate(cell(r, "hiredAt"))
    if (hired === null) row.errors.push("Date d'embauche invalide (JJ/MM/AAAA attendu)")
    else row.hiredAt = hired
    // Lot 12 : dès qu'une cellule du contrat est remplie, le contrat entier doit être valable ; sinon la ligne est refusée.
    const type = cell(r, "contractType"), weekly = cell(r, "weeklyHours"), end = cell(r, "contractEnd"), rate = cell(r, "hourlyRate")
    if (type || weekly || end || rate) {
      const code = parseContractType(type), endDay = parseImportDate(end)
      if (!code) row.errors.push("Type de contrat manquant ou inconnu (CDI, CDD, Apprentissage, Intérim ou Autre)")
      else if (endDay === null) row.errors.push("Fin de contrat invalide (JJ/MM/AAAA attendu)")
      else if (hired === "") row.errors.push("Date d'embauche obligatoire pour créer le contrat")
      else if (hired !== null) {
        const plan = planContract({ type: code, startDate: hired, endDate: endDay, weeklyHours: weekly, hourlyRate: rate, monthlyBase: "" })
        if (!plan.ok) row.errors.push(`Contrat : ${plan.error}`)
        else Object.assign(row, { contractType: code, weeklyHours: weekly, contractEnd: endDay, hourlyRate: rate })
      }
    }
    // Lot 17 : équipe facultative ; « Chef de l'équipe » n'a de sens qu'avec un nom d'équipe.
    if (row.team.length > 50) row.errors.push("Équipe : nom trop long (50 caractères au plus)")
    const lead = parseTeamLead(cell(r, "teamLead"))
    if (lead === null) row.errors.push("Chef de l'équipe : « oui » ou « non » attendu")
    else if (lead && !row.team) row.errors.push("Chef de l'équipe : indiquez le nom de l'équipe")
    else row.teamLead = lead
    out.push(row)
  })
  if (out.length === 0) return fail(COMFORT_ERRORS.empty)
  if (out.length > MAX_IMPORT_ROWS) return fail(COMFORT_ERRORS.tooManyRows)
  const first = new Map<string, number>()
  for (const row of out) {
    if (!row.email || row.errors.includes("E-mail invalide")) continue
    const before = first.get(row.email)
    if (before !== undefined) row.errors.push(`Même e-mail que la ligne ${before}`)
    else first.set(row.email, row.line)
  }
  return { ok: true, value: out }
}
