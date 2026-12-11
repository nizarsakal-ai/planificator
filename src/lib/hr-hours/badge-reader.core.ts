/**
 * Heures RH, lot 6 : logique PURE des relevés de pointeuse (aucune base, aucune horloge implicite).
 * Le relevé est le fichier texte que la pointeuse exporte (clé USB ou logiciel du fabricant) : une ligne par badgeage,
 * avec l'identifiant du salarié sur l'appareil puis la date et l'heure affichées par l'appareil. Les autres colonnes
 * sont ignorées, y compris le sens indiqué par l'appareil : beaucoup d'appareils le laissent à « arrivée » pour tout.
 * Le sens est décidé comme pour le téléphone et la tablette : une arrivée, puis un départ, puis une arrivée…
 */
import { MINUTE_MS, parseDay, type Plan } from "@/lib/hr-hours/hr-hours.core"
import { DOUBLE_PUNCH_MS, nextDirection, type PunchDirection } from "@/lib/hr-hours/attendance.core"

export const MAX_DEVICE_FILE_BYTES = 1_000_000
export const MAX_DEVICE_LINES = 5000
/** Un badgeage plus ancien n'est pas repris : les journées sont validées et la paie préparée depuis longtemps. */
export const MAX_DEVICE_AGE_DAYS = 400
export const OPEN_WINDOW_MS = 16 * 60 * MINUTE_MS

export const BADGE_ERRORS = {
  code: "Numéro de badge invalide : 1 à 24 chiffres ou lettres, sans espace.",
  taken: "Ce numéro de badge est déjà donné à un autre salarié.",
  employee: "Salarié introuvable.",
  none: "Ce salarié n'a pas de numéro de badge.",
  file: "Fichier illisible. Choisissez le relevé exporté par la pointeuse (fichier texte .dat, .txt ou .csv).",
  fileSize: "Fichier trop lourd (1 Mo au plus). Exportez une période plus courte.",
  empty: "Aucun badgeage lisible dans ce fichier.",
  tooMany: "Trop de lignes (5000 au plus). Exportez une période plus courte.",
  payload: "Aperçu périmé ou incomplet. Relisez le fichier.",
} as const

const fail = (error: string): { ok: false; error: string } => ({ ok: false, error })

/** Numéro de badge normalisé : sans espace ; tout en chiffres, les zéros de tête sont retirés (« 0012 » et « 12 » sont le même badge). */
export function normalizeBadge(raw: string): string | null {
  const s = raw.trim().replace(/^["']|["']$/g, "")
  if (!/^[A-Za-z0-9]{1,24}$/.test(s)) return null
  return /^\d+$/.test(s) ? s.replace(/^0+(?=\d)/, "") : s.toUpperCase()
}
export function planBadgeCode(raw: string): Plan<string> {
  const code = normalizeBadge(raw)
  return code ? { ok: true, value: code } : fail(BADGE_ERRORS.code)
}

export interface DeviceRow { line: number; badge: string; day: string; minute: number; second: number }
export interface RejectedLine { line: number; reason: string }
const ISO = /(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?/
const FR = /(\d{2})\/(\d{2})\/(\d{4})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?/

/**
 * Lit le texte d'un relevé. Chaque ligne utile porte l'identifiant du salarié (premier champ) puis une date et une heure
 * (2026-03-06 08:57:44 ou 06/03/2026 08:57). Une première ligne sans date est prise pour une ligne de titres.
 */
export function parseDeviceText(text: string): Plan<{ rows: DeviceRow[]; rejected: RejectedLine[] }> {
  const lines = text.replace(/^﻿/, "").split(/\r\n|\r|\n/)
  if (lines.filter((l) => l.trim() !== "").length > MAX_DEVICE_LINES) return fail(BADGE_ERRORS.tooMany)
  const rows: DeviceRow[] = [], rejected: RejectedLine[] = []
  lines.forEach((raw, i) => {
    const line = i + 1
    if (raw.trim() === "") return
    const iso = ISO.exec(raw), fr = iso ? null : FR.exec(raw)
    const m = iso ?? fr
    if (!m) { if (rows.length > 0 || rejected.length > 0 || line > 1) rejected.push({ line, reason: "Date et heure introuvables" }); return }
    const [y, mo, d] = iso ? [m[1], m[2], m[3]] : [m[3], m[2], m[1]]
    const day = `${y}-${mo}-${d}`, hour = Number(m[4]), min = Number(m[5]), second = m[6] ? Number(m[6]) : 0
    if (!parseDay(day) || hour > 23 || min > 59 || second > 59) { rejected.push({ line, reason: "Date ou heure impossible" }); return }
    const first = raw.slice(0, m.index).split(/[\t;,\s]+/).filter(Boolean)[0] ?? ""
    const badge = normalizeBadge(first)
    if (!badge) { rejected.push({ line, reason: "Numéro de badge illisible" }); return }
    rows.push({ line, badge, day, minute: hour * 60 + min, second })
  })
  if (rows.length === 0) return fail(BADGE_ERRORS.empty)
  return { ok: true, value: { rows, rejected } }
}

/** Clé d'une ligne de pointeuse : le badge et l'instant UTC à la seconde. La même ligne ne s'importe qu'une fois. */
export const deviceKeyOf = (badge: string, at: Date) => `${badge}@${at.toISOString().slice(0, 19)}Z`

export type DeviceSkip = "DUPLICATE" | "DOUBLE" | "VALIDATED" | "FUTURE" | "TOO_OLD" | "UNKNOWN_BADGE"
export const SKIP_LABEL: Record<DeviceSkip, string> = {
  DUPLICATE: "Déjà importé",
  DOUBLE: "Double badgeage (moins d'une minute)",
  VALIDATED: "Journée déjà validée",
  FUTURE: "Dans le futur",
  TOO_OLD: "Trop ancien (plus de 400 jours)",
  UNKNOWN_BADGE: "Badge inconnu",
}
/** Refus décidé sans la base : instant à venir, ou trop ancien. */
export function ageSkip(at: Date, now: Date): "FUTURE" | "TOO_OLD" | null {
  if (at.getTime() > now.getTime()) return "FUTURE"
  return now.getTime() - at.getTime() > MAX_DEVICE_AGE_DAYS * 1440 * MINUTE_MS ? "TOO_OLD" : null
}

export interface TimelinePunch { at: Date; direction: PunchDirection; day: Date }
/**
 * Place un badgeage de pointeuse parmi les badgeages valides déjà connus du salarié (`timeline`, ordre quelconque).
 * Le précédent est le dernier badgeage dans les 16 heures d'avant : à moins d'une minute d'un badgeage voisin, c'est un
 * double appui ; sinon le sens suit la règle commune, et un départ garde le jour de travail de son arrivée.
 */
export function placeDevicePunch(timeline: readonly TimelinePunch[], at: Date, localDay: Date): { skip: "DOUBLE" } | { skip: null; direction: PunchDirection; day: Date } {
  const t = at.getTime()
  if (timeline.some((p) => Math.abs(p.at.getTime() - t) < DOUBLE_PUNCH_MS)) return { skip: "DOUBLE" }
  let last: TimelinePunch | null = null
  for (const p of timeline) {
    const pt = p.at.getTime()
    if (pt <= t && t - pt <= OPEN_WINDOW_MS && (!last || pt > last.at.getTime())) last = p
  }
  const direction = nextDirection(last, at)
  return { skip: null, direction, day: direction === "OUT" && last ? last.day : localDay }
}
