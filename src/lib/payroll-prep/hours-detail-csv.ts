/**
 * Heures RH, lot 54 — export CSV du détail des heures d'une période de pré-paie, pour le cabinet comptable.
 * Une ligne par salarié : répartition des heures (normales, complémentaires, supplémentaires, nuit, jour férié), et les
 * repères qui n'ont pas d'élément dans l'export pour le logiciel de paie (dimanche, 1er mai, heures supplémentaires
 * depuis le 1er janvier, repos obligatoire dû, pris et restant), plus les acomptes.
 * Même format que l'export des variables : « ; », CRLF, BOM UTF-8, cellules neutralisées (csvCell).
 * Sans détail des heures (période d'avant le lot 4) : cellules d'heures vides, pas de zéro inventé.
 */
import { csvCell, eurosPlain, hoursDecimal, type PrepayLine } from "@/lib/payroll-prep/prepay.core"

export const DETAIL_CSV_HEADER = [
  "Salarié", "Identifiant", "Heures normales", "Heures complémentaires", "dont complémentaires à 25 %", "Heures supplémentaires à 25 %",
  "Heures supplémentaires à 50 %", "Heures de nuit", "Heures un jour férié", "dont 1er mai", "Heures le dimanche",
  "Heures supplémentaires depuis le 1er janvier", "Repos obligatoire dû", "Repos compensateur pris", "Repos restant à donner", "Acomptes (€)",
] as const

/** Repos encore à donner : dû moins pris, jamais négatif ; vide si le repos pris n'est pas connu. */
function remaining(due: number | undefined, taken: number | undefined): string {
  if (due === undefined || taken === undefined) return ""
  return hoursDecimal(Math.max(0, due - taken))
}
const opt = (n: number | undefined) => (n === undefined ? "" : hoursDecimal(n))

export function toDetailCsv(lines: readonly PrepayLine[]): string {
  const rows: string[][] = [[...DETAIL_CSV_HEADER]]
  for (const l of lines) {
    const h = l.hours
    const advance = l.advanceCents === undefined ? "" : eurosPlain(l.advanceCents)
    if (!h) { rows.push([l.name, l.employeeId, ...Array<string>(DETAIL_CSV_HEADER.length - 3).fill(""), advance]); continue }
    rows.push([
      l.name, l.employeeId, hoursDecimal(h.normalMinutes), hoursDecimal(h.complementaryMinutes ?? 0), hoursDecimal(h.complementary25Minutes ?? 0),
      hoursDecimal(h.overtime25Minutes), hoursDecimal(h.overtime50Minutes), hoursDecimal(h.nightMinutes), hoursDecimal(h.holidayMinutes ?? 0),
      hoursDecimal(h.mayDayMinutes ?? 0), hoursDecimal(h.sundayMinutes ?? 0), opt(h.yearOvertimeMinutes),
      h.yearOvertimeMinutes === undefined ? "" : hoursDecimal(h.mandatoryRestMinutes ?? 0), opt(h.restTakenMinutes),
      remaining(h.mandatoryRestMinutes, h.restTakenMinutes), advance,
    ])
  }
  return `﻿${rows.map((r) => r.map(csvCell).join(";")).join("\r\n")}\r\n`
}
