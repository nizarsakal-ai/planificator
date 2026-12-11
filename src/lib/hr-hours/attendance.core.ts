/**
 * Heures RH, lot 3 : logique PURE du pointage à plusieurs allers-retours et des présences (aucune base, aucune horloge
 * implicite). Un badgeage est un instant UTC avec un sens ; le « jour de travail » est le jour civil de l'arrivée dans le
 * fuseau de la société (un départ après minuit reste rattaché au jour de son arrivée).
 * Règles par défaut, à contrôler : retard au-delà de 5 minutes après le début du premier créneau publié ; une arrivée
 * sans départ est abandonnée après 16 heures.
 */
import { MINUTE_MS, addDays, localToUtc, parseDay, parseTime, shiftWorkMinutes, type Plan, type ShiftLike } from "@/lib/hr-hours/hr-hours.core"

export const PUNCH_DIRECTIONS = ["IN", "OUT"] as const
export type PunchDirection = (typeof PUNCH_DIRECTIONS)[number]
export const PUNCH_SOURCES = ["PHONE", "KIOSK", "MANUAL", "DEVICE"] as const
export type PunchSource = (typeof PUNCH_SOURCES)[number]
export const ATTENDANCE_STATUSES = ["PRESENT", "LATE", "ABSENT", "EXCUSED"] as const
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number]

export const DIRECTION_LABEL: Record<PunchDirection, string> = { IN: "Arrivée", OUT: "Départ" }
export const SOURCE_LABEL: Record<PunchSource, string> = { PHONE: "Téléphone", KIOSK: "Tablette", MANUAL: "Saisie manuelle", DEVICE: "Pointeuse" }
export const STATUS_LABEL: Record<AttendanceStatus, string> = { PRESENT: "Présent", LATE: "En retard", ABSENT: "Absent", EXCUSED: "Absence justifiée" }

/** Une arrivée restée sans départ au-delà de cette durée n'attend plus son départ : le badgeage suivant est une arrivée. */
export const OPEN_PUNCH_MAX_MINUTES = 16 * 60
/** Deux badgeages du même salarié à moins de cette durée : le second est un double appui, refusé. */
export const DOUBLE_PUNCH_MS = 60_000
export const LATE_TOLERANCE_MINUTES = 5
export const PIN_MAX_FAILURES = 5
export const PIN_LOCK_MINUTES = 15

export const ATTENDANCE_ERRORS = {
  employee: "Salarié introuvable.",
  double: "Badgeage déjà enregistré il y a moins d'une minute.",
  validated: "Cette journée est déjà validée. Annulez d'abord la validation pour la corriger.",
  position: "Position invalide.",
  day: "Jour invalide.",
  time: "Heure invalide (format 07:30).",
  direction: "Sens inconnu (arrivée ou départ).",
  reason: "Motif obligatoire (300 caractères au plus).",
  future: "Un badgeage ne peut pas être dans le futur.",
  duplicate: "Un badgeage identique existe déjà à cette minute.",
  punch: "Badgeage introuvable ou déjà annulé.",
  pin: "Code invalide : 4 à 6 chiffres.",
  pinWeak: "Code trop simple : évitez un même chiffre répété ou une suite (1234).",
  wrongPin: "Code incorrect.",
  locked: "Trop d'essais. Réessayez dans quelques minutes ou voyez votre responsable.",
  kiosk: "Tablette non reconnue. Demandez à votre responsable de l'enregistrer.",
  kioskName: "Nom de tablette obligatoire (80 caractères au plus).",
  kioskUnknown: "Tablette introuvable ou déjà retirée.",
  status: "Statut inconnu.",
  note: "Remarque trop longue (300 caractères au plus).",
  nothingToValidate: "Rien à valider pour ce salarié ce jour-là : ni créneau publié, ni badgeage, ni absence.",
  futureDay: "Une journée à venir ne peut pas être validée.",
  missingOut: "Il manque un départ : corrigez les badgeages avant de valider.",
  notValidated: "Cette journée n'est pas validée.",
  noneReady: "Aucune journée prête à valider.",
  bulkToday: "La journée n'est pas terminée : aujourd'hui, validez salarié par salarié.",
} as const

const fail = (error: string): { ok: false; error: string } => ({ ok: false, error })

// ───────────────────────────── badgeages ─────────────────────────────

export interface PunchLike { at: Date; direction: PunchDirection }

/** Sens du prochain badgeage : départ si la dernière écriture valide est une arrivée de moins de 16 heures, sinon arrivée. */
export function nextDirection(last: PunchLike | null, now: Date): PunchDirection {
  if (!last || last.direction !== "IN") return "IN"
  return now.getTime() - last.at.getTime() <= OPEN_PUNCH_MAX_MINUTES * MINUTE_MS ? "OUT" : "IN"
}
export const isDoublePunch = (last: Pick<PunchLike, "at"> | null, now: Date) => !!last && Math.abs(now.getTime() - last.at.getTime()) < DOUBLE_PUNCH_MS

export interface PunchPair<P extends PunchLike = PunchLike> { in: P; out: P | null }
/** Apparie les badgeages d'un jour (ordre chronologique) : chaque arrivée prend le départ qui la suit. Une arrivée suivie
 * d'une autre arrivée reste ouverte ; un départ sans arrivée est rendu à part (`orphans`). */
export function pairPunches<P extends PunchLike>(punches: readonly P[]): { pairs: PunchPair<P>[]; orphans: P[] } {
  const sorted = [...punches].sort((a, b) => a.at.getTime() - b.at.getTime())
  const pairs: PunchPair<P>[] = [], orphans: P[] = []
  let open: PunchPair<P> | null = null
  for (const p of sorted) {
    if (p.direction === "IN") { open = { in: p, out: null }; pairs.push(open) }
    else if (open && !open.out) { open.out = p; open = null }
    else orphans.push(p)
  }
  return { pairs, orphans }
}
/** Minutes travaillées : somme des allers-retours fermés (les pauses entre deux allers-retours ne comptent pas). */
export const workedMinutes = (pairs: readonly PunchPair[]) =>
  pairs.reduce((n, p) => n + (p.out ? Math.max(0, Math.round((p.out.at.getTime() - p.in.at.getTime()) / MINUTE_MS)) : 0), 0)

/** Résumé du jour pour `timeclocks` : première arrivée, et dernier départ seulement si le dernier aller-retour est fermé. */
export function daySummary<P extends PunchLike>(punches: readonly P[]): { firstIn: P | null; lastOut: P | null } {
  const { pairs } = pairPunches(punches)
  if (pairs.length === 0) return { firstIn: null, lastOut: null }
  return { firstIn: pairs[0].in, lastOut: pairs[pairs.length - 1].out }
}

export function validPosition(lat: unknown, lng: unknown): { lat: number; lng: number } | null {
  if (typeof lat !== "number" || typeof lng !== "number" || !Number.isFinite(lat) || !Number.isFinite(lng)) return null
  return lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180 ? { lat, lng } : null
}

// ───────────────────────────── lot 14 : distance au chantier ─────────────────────────────

/** Au-delà de cette distance du chantier, un badgeage par téléphone est signalé au responsable (jamais refusé). */
export const WORKSITE_ZONE_METERS = 300
/** Distance à vol d'oiseau entre deux positions, en mètres (formule de haversine, Terre de 6 371 km de rayon). */
export function distanceMeters(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (d: number) => (d * Math.PI) / 180
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2
  return Math.round(2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h))))
}
export interface PunchDistance { meters: number; inZone: boolean }
/** Distance d'un badgeage au chantier du jour ; `null` si l'une des deux positions manque ou est invalide. */
export function punchDistance(punch: { lat: number | null; lng: number | null }, worksite: { latitude: number | null; longitude: number | null } | null): PunchDistance | null {
  const from = validPosition(punch.lat, punch.lng), to = worksite ? validPosition(worksite.latitude, worksite.longitude) : null
  if (!from || !to) return null
  const meters = distanceMeters(from, to)
  return { meters, inZone: meters <= WORKSITE_ZONE_METERS }
}
/** « 80 m », « 1,2 km », « 14 km » : arrondi lisible, sans fausse précision (un téléphone se trompe de dizaines de mètres). */
export function fmtDistance(meters: number): string {
  if (meters < 1000) return `${Math.max(10, Math.round(meters / 10) * 10)} m`
  const km = meters / 1000
  return `${km < 10 ? (Math.round(km * 10) / 10).toString().replace(".", ",") : Math.round(km)} km`
}

export interface ManualPunchDraft { day: Date; at: Date; direction: PunchDirection; note: string }
/** Saisie manuelle par un responsable : jour de travail, heure locale, sens et motif. `nextDay` : l'heure est le lendemain
 * du jour de travail (départ après minuit). */
export function planManualPunch(input: { day: string; time: string; direction: string; reason: string; nextDay: boolean }, timeZone: string, now: Date): Plan<ManualPunchDraft> {
  const day = parseDay(input.day)
  if (!day) return fail(ATTENDANCE_ERRORS.day)
  const minute = parseTime(input.time)
  if (minute === null) return fail(ATTENDANCE_ERRORS.time)
  if (!(PUNCH_DIRECTIONS as readonly string[]).includes(input.direction)) return fail(ATTENDANCE_ERRORS.direction)
  if (input.reason.length < 1 || input.reason.length > 300) return fail(ATTENDANCE_ERRORS.reason)
  const at = localToUtc(input.nextDay ? addDays(day, 1) : day, minute, timeZone)
  if (at.getTime() > now.getTime()) return fail(ATTENDANCE_ERRORS.future)
  return { ok: true, value: { day, at, direction: input.direction as PunchDirection, note: input.reason } }
}

// ───────────────────────────── code personnel ─────────────────────────────

const SEQUENCES = "01234567890 09876543210"
export function planPin(pin: string): Plan<string> {
  if (!/^\d{4,6}$/.test(pin)) return fail(ATTENDANCE_ERRORS.pin)
  if (/^(\d)\1+$/.test(pin) || SEQUENCES.includes(pin)) return fail(ATTENDANCE_ERRORS.pinWeak)
  return { ok: true, value: pin }
}
/** Après `failures` essais faux d'affilée : instant de fin de blocage, ou `null` tant que le seuil n'est pas atteint. */
export const lockAfter = (failures: number, now: Date) => (failures >= PIN_MAX_FAILURES ? new Date(now.getTime() + PIN_LOCK_MINUTES * MINUTE_MS) : null)

// ───────────────────────────── présences ─────────────────────────────

export type AttendanceFlag = "MISSING_OUT" | "UNPLANNED" | "EARLY_LEAVE" | "ORPHAN_OUT"
export const FLAG_LABEL: Record<AttendanceFlag, string> = {
  MISSING_OUT: "Départ manquant", UNPLANNED: "Hors planning", EARLY_LEAVE: "Départ avant la fin", ORPHAN_OUT: "Départ sans arrivée",
}
export interface DayAssessment {
  plannedMinutes: number; workedMinutes: number; lateMinutes: number; earlyLeaveMinutes: number
  firstIn: Date | null; lastOut: Date | null; open: boolean
  /** Statut proposé ; `null` : rien à valider (pas de créneau, pas de badgeage) ou créneau pas encore commencé. */
  suggestion: AttendanceStatus | null
  flags: AttendanceFlag[]
}
/**
 * Compare les créneaux PUBLIÉS du jour, les badgeages valides du jour et l'absence validée éventuelle.
 * `shifts` : créneaux dont le début tombe ce jour-là. `now` sert à savoir si un créneau a commencé et si une arrivée
 * sans départ est encore « en cours ».
 */
export function assessDay(input: { shifts: readonly Pick<ShiftLike, "startAt" | "endAt" | "breakMinutes">[]; punches: readonly PunchLike[]; excused: boolean; now: Date }): DayAssessment {
  const { pairs, orphans } = pairPunches(input.punches)
  const shifts = [...input.shifts].sort((a, b) => a.startAt.getTime() - b.startAt.getTime())
  const plannedMinutes = Math.min(1440, shifts.reduce((n, s) => n + shiftWorkMinutes(s), 0))
  const worked = Math.min(2880, workedMinutes(pairs))
  const firstIn = pairs[0]?.in.at ?? null
  const last = pairs[pairs.length - 1] ?? null
  const lastOut = last?.out?.at ?? null
  const stillOpen = !!last && !last.out
  const open = stillOpen && input.now.getTime() - last.in.at.getTime() <= OPEN_PUNCH_MAX_MINUTES * MINUTE_MS
  const firstStart = shifts[0]?.startAt ?? null
  const lastEnd = shifts.length ? shifts.reduce((m, s) => Math.max(m, s.endAt.getTime()), 0) : null
  const lateMinutes = firstStart && firstIn ? Math.min(1440, Math.max(0, Math.floor((firstIn.getTime() - firstStart.getTime()) / MINUTE_MS))) : 0
  const earlyLeaveMinutes = lastEnd !== null && lastOut && !stillOpen ? Math.max(0, Math.floor((lastEnd - lastOut.getTime()) / MINUTE_MS)) : 0
  const flags: AttendanceFlag[] = []
  if (stillOpen && !open) flags.push("MISSING_OUT")
  if (orphans.length > 0) flags.push("ORPHAN_OUT")
  if (shifts.length === 0 && pairs.length > 0) flags.push("UNPLANNED")
  if (earlyLeaveMinutes > LATE_TOLERANCE_MINUTES) flags.push("EARLY_LEAVE")
  let suggestion: AttendanceStatus | null = null
  if (firstIn) suggestion = lateMinutes > LATE_TOLERANCE_MINUTES ? "LATE" : "PRESENT"
  else if (input.excused) suggestion = "EXCUSED"
  else if (firstStart && input.now.getTime() > firstStart.getTime() + LATE_TOLERANCE_MINUTES * MINUTE_MS) suggestion = "ABSENT"
  return { plannedMinutes, workedMinutes: worked, lateMinutes: suggestion === "LATE" || suggestion === "PRESENT" ? lateMinutes : 0, earlyLeaveMinutes, firstIn, lastOut, open, suggestion, flags }
}
/** Une journée peut être validée si un statut est connu, qu'aucun aller-retour n'est en cours et qu'aucun départ ne manque. */
export function validationBlocker(a: DayAssessment, chosen: AttendanceStatus | null): string | null {
  if (!(chosen ?? a.suggestion)) return ATTENDANCE_ERRORS.nothingToValidate
  if (a.open || a.flags.includes("MISSING_OUT")) return ATTENDANCE_ERRORS.missingOut
  return null
}

// ───────────────────────────── lot 7 : périmètre d'un chef d'équipe ─────────────────────────────

/** Fiches dont le chef d'équipe `leaderEmployeeId` voit et valide les présences : membres de ses équipes, sans doublon,
 * lui-même exclu (personne ne valide sa propre journée). L'appelant ne passe que des équipes actives et des membres actuels. */
export function teamScopeOf(leaderEmployeeId: string, teams: readonly { members: readonly { employeeId: string }[] }[]): string[] {
  return [...new Set(teams.flatMap((t) => t.members.map((m) => m.employeeId)))].filter((id) => id !== leaderEmployeeId).sort()
}
