/**
 * Export tableur du coût des logements par chantier (mêmes chiffres que le tableau de la page Logements).
 * Séparateur « ; », virgule décimale, BOM UTF-8 et fin de ligne CRLF pour une ouverture directe dans Excel.
 */
import { csvCell } from "@/lib/payroll-prep/prepay.core"
import type { HousingCostByWorksite } from "@/lib/housing/housing-cost-by-worksite"

const monthFormat = new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" })

function monthLabel(key: string): string {
  const name = monthFormat.format(new Date(`${key}-01T00:00:00Z`))
  return name.charAt(0).toUpperCase() + name.slice(1)
}

/** 123456 centimes → « 1234,56 » (sans espace de milliers, lisible par les tableurs). */
export function euroAmount(cents: number): string {
  const sign = cents < 0 ? "-" : ""
  const abs = Math.abs(cents)
  return `${sign}${Math.floor(abs / 100)},${String(abs % 100).padStart(2, "0")}`
}

export function housingCostCsv(data: HousingCostByWorksite): string {
  const header = ["Chantier", ...data.months.map((m) => `${monthLabel(m)} (€)`), "Total (€)"]
  const totals = data.months.map((_, i) => data.rows.reduce((sum, r) => sum + r.cents[i], 0))
  const rows = [
    header,
    ...data.rows.map((r) => [r.name, ...r.cents.map(euroAmount), euroAmount(r.totalCents)]),
    ["Total", ...totals.map(euroAmount), euroAmount(totals.reduce((a, b) => a + b, 0))],
  ]
  if (data.staysWithoutPrice > 0) {
    rows.push([`${data.staysWithoutPrice} séjour(s) sans prix non compté(s)`])
  }
  return `﻿${rows.map((r) => r.map(csvCell).join(";")).join("\r\n")}\r\n`
}
