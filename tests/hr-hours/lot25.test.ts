/**
 * Heures RH, lot 25 — base mensuelle et pauses dans le rapport d'heures (écran et Excel), comme les colonnes « base
 * mensuelle » et « pauses » du rapport d'activité de l'original. Tests purs (calcul) et de câblage (écran, classeur).
 */
import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
import { describe, it } from "node:test"
import ExcelJS from "exceljs"
import { buildHoursReport, fmtMinutes, monthlyBaseMinutes, parseDay, type ContractLike, type ShiftLike } from "@/lib/hr-hours/hr-hours.core"
import { hoursReportWorkbook } from "@/lib/hr-hours/hours-report-xlsx"

const read = (p: string) => readFileSync(p, "utf8")
const TZ = "Europe/Paris"
const day = (s: string) => parseDay(s) as Date
const emp = { id: "e1", firstName: "Oda", lastName: "Berg", jobTitle: null }
const contract = (weeklyMinutes: number, monthlyBaseCents: number | null = null): ContractLike => ({ id: "c1", employeeId: "e1", type: "CDI", startDate: day("2026-01-01"), endDate: null, weeklyMinutes, hourlyRateCents: null, monthlyBaseCents })
/** Créneau de 9 h à 17 h (heure de Paris, hiver) avec une pause. */
const shift = (d: string, breakMinutes: number, id = d): ShiftLike => ({ id, employeeId: "e1", startAt: new Date(`${d}T08:00:00Z`), endAt: new Date(`${d}T16:00:00Z`), breakMinutes })
const report = (shifts: ShiftLike[], contracts: ContractLike[] = [contract(2100)]) =>
  buildHoursReport({ employees: [emp], contracts, shifts, timeclocks: [], from: day("2026-12-01"), to: day("2026-12-31"), timeZone: TZ })[0]

describe("base mensuelle", () => {
  it("durée hebdomadaire × 52 ÷ 12, à la minute près", () => {
    assert.equal(monthlyBaseMinutes(2100), 9100) // 35 h → 151 h 40
    assert.equal(fmtMinutes(monthlyBaseMinutes(2100)), "151h40")
    assert.equal(monthlyBaseMinutes(2340), 10140) // 39 h → 169 h
    assert.equal(monthlyBaseMinutes(1440), 6240) // 24 h → 104 h
    assert.equal(monthlyBaseMinutes(1050), 4550) // 17 h 30 → 75 h 50
    assert.equal(monthlyBaseMinutes(0), 0)
  })
})

describe("pauses", () => {
  it("somme des pauses des créneaux du mois, déjà retirées des heures prévues", () => {
    const r = report([shift("2026-12-01", 60), shift("2026-12-02", 45), shift("2026-12-03", 0)])
    assert.equal(r.breakMinutes, 105)
    assert.equal(r.plannedMinutes, 3 * 480 - 105)
  })
  it("un créneau hors du mois (semaine à cheval) ne compte pas ses pauses", () => {
    const r = report([shift("2026-11-30", 60), shift("2026-12-01", 30)])
    assert.equal(r.breakMinutes, 30)
  })
  it("sans créneau : zéro", () => assert.equal(report([]).breakMinutes, 0))
})

describe("classeur Excel", () => {
  it("colonnes « Base mensuelle (heures) » et « Pauses déduites » remplies", async () => {
    const r = report([shift("2026-12-01", 60)], [contract(2100, 190000)])
    const buf = await hoursReportWorkbook({ rows: [r], mondays: r.weeks.map((w) => w.monday), from: day("2026-12-01"), to: day("2026-12-31"), companyName: "Société test" })
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(buf as unknown as ArrayBuffer)
    const ws = wb.getWorksheet("Heures")!
    const header = (ws.getRow(3).values as unknown[]).slice(1)
    const row = (ws.getRow(4).values as unknown[]).slice(1)
    const at = (name: string) => row[header.indexOf(name)]
    assert.equal(at("Base mensuelle (heures)"), 151.67)
    assert.equal(at("Base mensuelle (€)"), 1900)
    assert.equal(at("Pauses déduites"), 1)
    assert.equal(at("Heures prévues"), 7)
    assert.ok(header.indexOf("Pauses déduites") === header.indexOf("Heures prévues") + 1)
    assert.match(String(ws.getRow(2).getCell(1).value), /Pauses déduites : pauses saisies sur les créneaux, déjà retirées des heures prévues\. Base mensuelle : heures par semaine × 52 ÷ 12\./)
  })
})

describe("câblage", () => {
  it("écran : colonnes Base mens. et Pauses, au total, note de bas de tableau", () => {
    const view = read("src/components/hr-hours/HoursReportView.tsx")
    assert.match(view, /colSpan=\{4\} className="border-l px-3 py-1 text-center">Contrat/)
    assert.match(view, /colSpan=\{[78]\} className="border-l px-3 py-1 text-center">Total prévu/)
    assert.match(view, /fmtMinutes\(monthlyBaseMinutes\(r\.contract\.weeklyMinutes\)\)/)
    assert.match(view, /fmtCents\(r\.contract\.monthlyBaseCents\)/)
    assert.match(view, /fmtMinutes\(r\.breakMinutes\)/)
    assert.match(view, /fmtMinutes\(total\(\(r\) => r\.breakMinutes\)\)/)
    assert.match(view, /colSpan=\{5\} className="sticky left-0 bg-slate-50 px-3 py-2 text-left">Total/)
    assert.match(view, /Base mensuelle : durée hebdomadaire du contrat × 52 semaines ÷ 12 mois \(35 h = 151h40\)/)
  })
  it("aucune migration pour ce lot : rien n'est ajouté à la base", () => {
    const dirs = readdirSync("prisma/migrations").filter((d) => /^\d{14}_/.test(d))
    assert.ok(!dirs.some((d) => /monthly_base|break_minutes|lot25/.test(d)))
  })
})
