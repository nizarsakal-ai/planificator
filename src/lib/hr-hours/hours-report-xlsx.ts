// Heures RH, lot 1 : classeur Excel du rapport d'heures. Heures en nombres décimaux (7 h 30 = 7,5) pour pouvoir les
// additionner ; textes écrits comme des chaînes (jamais comme des formules).
import ExcelJS from "exceljs"
import { CONTRACT_TYPE_LABEL, formatDay, monthlyBaseMinutes, type ReportRow } from "@/lib/hr-hours/hr-hours.core"
import { LEGAL_HOURS_RULES, rulesSentence, timeRulesSentence, type HoursRules, quotaPhrase } from "@/lib/hr-hours/hours-rules.core"
import { PUBLIC_HOLIDAY_NAMES } from "@/lib/hr-hours/leave.core"

const hours = (minutes: number) => Math.round((minutes / 60) * 100) / 100
/** Texte sûr pour une cellule : une valeur qui commence comme une formule est préfixée d'une apostrophe. */
export const safeCell = (v: string) => (/^[=+\-@\t\r]/.test(v) ? `'${v}` : v)

export async function hoursReportWorkbook(input: { rows: readonly ReportRow[]; mondays: readonly string[]; from: Date; to: Date; companyName: string; rules?: HoursRules }): Promise<Buffer> {
  const rules = input.rules ?? LEGAL_HOURS_RULES
  const capLabel = rules.complementaryCap === "THIRD" ? "Semaines au-delà du tiers" : "Semaines au-delà du dixième"
  const wb = new ExcelJS.Workbook()
  wb.creator = "Planificator"
  const ws = wb.addWorksheet("Heures", { views: [{ state: "frozen", xSplit: 2, ySplit: 3 }] })
  ws.addRow([safeCell(input.companyName), `Rapport d'heures du ${formatDay(input.from)} au ${formatDay(input.to)}`])
  // Lot 23 : la note dit les règles appliquées (règle légale ou celles de la convention réglées en pré-paie).
  ws.addRow([`Heures en décimal (7 h 30 = 7,5). Heures complémentaires (temps partiel) : au-delà du contrat, jusqu'à 35 h. Heures supplémentaires : au-delà du contrat et de 35 h. ${rulesSentence(rules)} Semaines entières terminées dans la période. ${timeRulesSentence(rules, PUBLIC_HOLIDAY_NAMES)} Heures de nuit : heures dans la plage de nuit, pause répartie au prorata, changement d'heure compris. Heures de jour férié : heures qui tombent un de ces jours (à l'heure près, un créneau de nuit est coupé à minuit), déjà comptées dans les heures prévues ; celles du 1er mai, jour chômé, sont payées double si elles sont travaillées. Heures supplémentaires depuis le 1er janvier : à comparer au ${quotaPhrase(rules)} ; au-delà, repos obligatoire dû de 50 % des heures en plus jusqu'à 20 salariés, 100 % au-delà. Heures du dimanche : heures qui tombent un dimanche (à l'heure près, un créneau de nuit est coupé à minuit), déjà comptées dans les heures prévues (majoration selon votre convention ou le contrat). Pauses déduites : pauses saisies sur les créneaux, déjà retirées des heures prévues. Base mensuelle : heures par semaine × 52 ÷ 12. À contrôler avant la paie.`])
  const header = [
    "Nom", "Prénom", "Poste", "Contrat", "Heures / semaine", "Taux horaire (€)", "Base mensuelle (heures)", "Base mensuelle (€)",
    ...input.mondays.map((m) => `Sem. du ${m}`),
    "Heures prévues", "Pauses déduites", "Heures normales", "Heures complémentaires", "dont complémentaires à 25 %", capLabel, "Heures supplémentaires", "Heures supplémentaires depuis le 1er janvier", "Repos obligatoire dû (au-delà du contingent)", "Repos compensateur pris depuis le 1er janvier", "Heures de nuit", "Heures du dimanche", "Heures un jour férié", "Heures du 1er mai (payé double)", "Jours prévus", "Heures pointées", "Écart pointé − prévu",
  ]
  ws.addRow(header).font = { bold: true }
  for (const r of input.rows) {
    ws.addRow([
      safeCell(r.employee.lastName), safeCell(r.employee.firstName), safeCell(r.employee.jobTitle ?? ""),
      r.contract ? CONTRACT_TYPE_LABEL[r.contract.type] : "", r.contract ? hours(r.contract.weeklyMinutes) : null,
      r.contract?.hourlyRateCents != null ? r.contract.hourlyRateCents / 100 : null, r.contract ? hours(monthlyBaseMinutes(r.contract.weeklyMinutes)) : null, r.contract?.monthlyBaseCents != null ? r.contract.monthlyBaseCents / 100 : null,
      ...r.weeks.map((w) => hours(w.plannedMinutes)),
      hours(r.plannedMinutes), hours(r.breakMinutes), hours(r.normalMinutes), hours(r.complementaryMinutes), hours(r.complementary25Minutes), rules.complementaryCap === "THIRD" ? r.complementaryOverThirdWeeks : r.complementaryOverTenthWeeks, hours(r.overtimeMinutes), r.yearOvertimeMinutes === undefined ? null : hours(r.yearOvertimeMinutes), r.mandatoryRestMinutes === undefined ? null : hours(r.mandatoryRestMinutes), r.restTakenMinutes === undefined ? null : hours(r.restTakenMinutes), hours(r.nightMinutes), hours(r.sundayMinutes), hours(r.holidayMinutes), hours(r.mayDayMinutes), r.plannedDays, hours(r.workedMinutes),
      r.gapMinutes === null ? null : hours(r.gapMinutes),
    ])
  }
  ws.columns.forEach((c, i) => { c.width = i < 3 ? 22 : 16; if (i >= 4) c.numFmt = "0.00" })
  ws.getColumn(header.indexOf("Jours prévus") + 1).numFmt = "0"
  ws.getColumn(header.indexOf(capLabel) + 1).numFmt = "0"
  ws.getRow(1).font = { bold: true }
  return Buffer.from(await wb.xlsx.writeBuffer())
}
