/**
 * Heures RH, lot 54 — export CSV du détail des heures de la pré-paie (dimanche, 1er mai, repos dû, pris, restant…).
 * Tests purs et de câblage.
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import { DETAIL_CSV_HEADER, toDetailCsv } from "@/lib/payroll-prep/hours-detail-csv"
import type { PrepayLine } from "@/lib/payroll-prep/prepay.core"

const base: PrepayLine = { employeeId: "e1", name: "Dupont Jean", workedMinutes: 0, workedDays: 0, absenceDays: { VACATION: 0, SICK: 0, UNPAID: 0, TRAINING: 0, OTHER: 0 }, bonusCents: "0", expenseCents: "0" }
const rowsOf = (csv: string) => csv.replace(/^﻿/, "").split("\r\n").filter((r) => r !== "").map((r) => r.split(";"))

describe("détail des heures en CSV", () => {
  it("format : BOM, « ; », CRLF, en-tête de 16 colonnes", () => {
    const csv = toDetailCsv([])
    assert.ok(csv.startsWith("﻿"))
    assert.ok(csv.endsWith("\r\n"))
    assert.equal(DETAIL_CSV_HEADER.length, 16)
    assert.deepEqual(rowsOf(csv)[0], [...DETAIL_CSV_HEADER])
  })
  it("une ligne complète : heures, dimanche, 1er mai, année, repos dû, pris, reste, acomptes", () => {
    const l: PrepayLine = { ...base, advanceCents: "15000", hours: { normalMinutes: 8100, overtime25Minutes: 2400, overtime50Minutes: 2100, nightMinutes: 0, complementaryMinutes: 0, holidayMinutes: 600, mayDayMinutes: 540, sundayMinutes: 540, yearOvertimeMinutes: 42300, mandatoryRestMinutes: 14550, restTakenMinutes: 2100 } }
    assert.deepEqual(rowsOf(toDetailCsv([l]))[1], ["Dupont Jean", "e1", "135,00", "0,00", "0,00", "40,00", "35,00", "0,00", "10,00", "9,00", "9,00", "705,00", "242,50", "35,00", "207,50", "150,00"])
  })
  it("repos pris supérieur au dû : reste à 0 ; sans repos connu : cellules vides", () => {
    const over: PrepayLine = { ...base, hours: { normalMinutes: 60, overtime25Minutes: 0, overtime50Minutes: 0, nightMinutes: 0, yearOvertimeMinutes: 14000, mandatoryRestMinutes: 400, restTakenMinutes: 900 } }
    assert.deepEqual(rowsOf(toDetailCsv([over]))[1].slice(11), ["233,33", "6,67", "15,00", "0,00", ""])
    const plain: PrepayLine = { ...base, hours: { normalMinutes: 60, overtime25Minutes: 0, overtime50Minutes: 0, nightMinutes: 0 } }
    assert.deepEqual(rowsOf(toDetailCsv([plain]))[1].slice(11), ["", "", "", "", ""])
  })
  it("période sans détail des heures : cellules d'heures vides, pas de zéro inventé", () => {
    const row = rowsOf(toDetailCsv([{ ...base, advanceCents: "5000" }]))[1]
    assert.equal(row.length, 16)
    assert.deepEqual(row.slice(2, 15), Array(13).fill(""))
    assert.equal(row[15], "50,00")
  })
  it("cellules neutralisées (formules)", () => {
    assert.ok(toDetailCsv([{ ...base, name: "=HYPERLINK(1)" }]).includes("'=HYPERLINK(1);e1;"))
  })
})

describe("câblage", () => {
  it("route : ?format=detail derrière HR_PAYROLL_ENABLED, fichier provisoire nommé comme tel", () => {
    const route = readFileSync("src/app/(dashboard)/pre-paie/[periodId]/export/route.ts", "utf8")
    assert.match(route, /if \(format !== null && format !== "paie" && format !== "detail"\) return none\(404\)/)
    assert.match(route, /if \(format === "detail"\) \{\s*if \(!isHrPayrollEnabled\(\)\) return none\(404\)/)
    assert.ok(route.indexOf("if (!v.intact)") < route.indexOf('if (format === "detail")'), "instantané altéré : aucun export")
    assert.match(route, /detail-heures-\$\{v\.period\.year\}[\s\S]*-PROVISOIRE[\s\S]*toDetailCsv\(v\.lines\)/)
  })
  it("page : lien « Détail des heures (CSV) » à côté de l'export pour le logiciel de paie", () => {
    const page = readFileSync("src/app/(dashboard)/pre-paie/[periodId]/page.tsx", "utf8")
    assert.match(page, /href=\{`\/pre-paie\/\$\{v\.period\.id\}\/export\?format=detail`\}[^>]*>Détail des heures \(CSV\{open \? ", provisoire" : ""\}\)<\/a>/)
  })
})
