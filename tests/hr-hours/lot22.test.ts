/**
 * Heures RH, lot 22 — heures complémentaires des temps partiels : majoration 10 % jusqu'au dixième du contrat, 25 %
 * au-delà, et semaines au-delà du plafond légal (dixième ; tiers au plus si la convention le prévoit) signalées.
 * Tests purs (règle, rapport, pré-paie, export) et de câblage (écrans, classeur, migration).
 */
import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
import { describe, it } from "node:test"
import { buildHoursReport, parseDay, splitComplementaryWeek, type ContractLike, type ShiftLike } from "@/lib/hr-hours/hr-hours.core"
import { buildPayrollExport, computeHoursDetail, elementValues, ELEMENT_LABEL, PAYROLL_ELEMENTS } from "@/lib/payroll-prep/payroll-detail.core"

const read = (p: string) => readFileSync(p, "utf8")
const TZ = "Europe/Paris"
const day = (s: string) => parseDay(s) as Date
const h = (n: number) => n * 60
const contract = (weeklyHours: number): ContractLike => ({ id: "c1", employeeId: "e1", type: "CDI", startDate: day("2026-01-01"), endDate: null, weeklyMinutes: h(weeklyHours), hourlyRateCents: null, monthlyBaseCents: null })
const shift = (d: string, startHour: number, minutes: number): ShiftLike => {
  const startAt = new Date(`${d}T${String(startHour - 1).padStart(2, "0")}:00:00Z`)
  return { id: `${d}-${startHour}`, employeeId: "e1", startAt, endAt: new Date(startAt.getTime() + minutes * 60_000), breakMinutes: 0 }
}
/** Semaine du 2 au 6 novembre 2026 : `total` minutes réparties sur cinq jours. */
const week = (total: number) => ["02", "03", "04", "05", "06"].map((n) => shift(`2026-11-${n}`, 8, total / 5))
const report = (weeklyHours: number, total: number) => buildHoursReport({
  employees: [{ id: "e1", firstName: "Ana", lastName: "Martin", jobTitle: null }], contracts: [contract(weeklyHours)], shifts: week(total), timeclocks: [],
  from: day("2026-11-01"), to: day("2026-11-30"), timeZone: TZ,
})[0]

describe("règle d'une semaine", () => {
  it("contrat de 24 h : dixième 2 h 24, tiers 8 h", () => {
    assert.deepEqual(splitComplementaryWeek(h(2), h(24)), { at10Minutes: h(2), at25Minutes: 0, overTenth: false, overThird: false, overCap: false })
    assert.deepEqual(splitComplementaryWeek(144, h(24)), { at10Minutes: 144, at25Minutes: 0, overTenth: false, overThird: false, overCap: false })
    assert.deepEqual(splitComplementaryWeek(h(5), h(24)), { at10Minutes: 144, at25Minutes: h(5) - 144, overTenth: true, overThird: false, overCap: true })
    assert.deepEqual(splitComplementaryWeek(h(9), h(24)), { at10Minutes: 144, at25Minutes: h(9) - 144, overTenth: true, overThird: true, overCap: true })
  })
  it("rien à découper : zéro ; jamais de valeur négative", () => {
    assert.deepEqual(splitComplementaryWeek(0, h(20)), { at10Minutes: 0, at25Minutes: 0, overTenth: false, overThird: false, overCap: false })
    assert.deepEqual(splitComplementaryWeek(-30, h(20)), { at10Minutes: 0, at25Minutes: 0, overTenth: false, overThird: false, overCap: false })
  })
  it("le total se retrouve toujours", () => {
    for (const weekly of [h(10), h(20), h(24), h(30), h(34)]) for (const c of [0, 1, 59, 120, 600, 1000]) {
      const s = splitComplementaryWeek(c, weekly)
      assert.equal(s.at10Minutes + s.at25Minutes, c)
    }
  })
})

describe("rapport d'heures", () => {
  it("20 h de contrat, 21 h 30 prévues : 1 h 30 complémentaires, toutes à 10 %, aucune alerte", () => {
    const r = report(20, h(21.5))
    assert.deepEqual([r.complementaryMinutes, r.complementary25Minutes, r.complementaryOverTenthWeeks, r.complementaryOverThirdWeeks], [90, 0, 0, 0])
  })
  it("20 h de contrat, 25 h prévues : 5 h, dont 3 h à 25 %, au-delà du dixième", () => {
    const r = report(20, h(25))
    assert.deepEqual([r.complementaryMinutes, r.complementary25Minutes, r.complementaryOverTenthWeeks, r.complementaryOverThirdWeeks], [h(5), h(3), 1, 0])
  })
  it("20 h de contrat, 30 h prévues : au-delà du tiers (6 h 40)", () => {
    const r = report(20, h(30))
    assert.deepEqual([r.complementaryMinutes, r.complementary25Minutes, r.complementaryOverTenthWeeks, r.complementaryOverThirdWeeks], [h(10), h(8), 1, 1])
  })
  it("temps plein : rien de complémentaire, aucune alerte", () => {
    const r = report(35, h(40))
    assert.deepEqual([r.complementaryMinutes, r.complementary25Minutes, r.complementaryOverTenthWeeks], [0, 0, 0])
  })
})

describe("pré-paie et export", () => {
  const seg = (d: string, minutes: number) => ({ employeeId: "e1", day: d, startAt: new Date(`${d}T07:00:00Z`), endAt: new Date(new Date(`${d}T07:00:00Z`).getTime() + minutes * 60_000) })
  const weekly = (hours: number) => [{ employeeId: "e1", startDate: day("2026-01-01"), endDate: null, weeklyMinutes: h(hours) }]
  it("détail du mois : part à 25 % et semaines au-delà du dixième ; absentes sans complémentaires", () => {
    const d = computeHoursDetail(2026, 11, ["02", "03", "04", "05", "06"].map((n) => seg(`2026-11-${n}`, h(5))), weekly(20), TZ).get("e1")
    assert.deepEqual([d?.complementaryMinutes, d?.complementary25Minutes, d?.complementaryOverTenthWeeks], [h(5), h(3), 1])
    const full = computeHoursDetail(2026, 11, ["02", "03", "04", "05", "06"].map((n) => seg(`2026-11-${n}`, h(7))), weekly(35), TZ).get("e1")
    assert.equal(full && "complementary25Minutes" in full, false)
  })
  it("deux éléments d'export : 10 % et 25 % ; période d'avant ce lot : tout sur l'élément 10 %", () => {
    assert.equal(ELEMENT_LABEL.COMPLEMENTARY_25, "Heures complémentaires à 25 % (au-delà du dixième du contrat)")
    assert.equal(PAYROLL_ELEMENTS.indexOf("COMPLEMENTARY_25"), PAYROLL_ELEMENTS.indexOf("COMPLEMENTARY_HOURS") + 1)
    const base = { employeeId: "e1", name: "Ana", absenceDays: { VACATION: 0, SICK: 0, UNPAID: 0, TRAINING: 0, OTHER: 0 } } as unknown as Parameters<typeof elementValues>[0]
    const hours = { normalMinutes: h(80), overtime25Minutes: 0, overtime50Minutes: 0, nightMinutes: 0, complementaryMinutes: h(5) }
    assert.deepEqual(elementValues({ ...base, hours: { ...hours, complementary25Minutes: h(3) } }).slice(1), [{ element: "COMPLEMENTARY_HOURS", value: "2,00" }, { element: "COMPLEMENTARY_25", value: "3,00" }])
    assert.deepEqual(elementValues({ ...base, hours }).slice(1), [{ element: "COMPLEMENTARY_HOURS", value: "5,00" }])
  })
  it("code manquant pour la part à 25 % : signalé, pas exporté", () => {
    const line = { employeeId: "e1", name: "Ana", absenceDays: { VACATION: 0, SICK: 0, UNPAID: 0, TRAINING: 0, OTHER: 0 }, hours: { normalMinutes: h(80), overtime25Minutes: 0, overtime50Minutes: 0, nightMinutes: 0, complementaryMinutes: h(5), complementary25Minutes: h(3) } } as unknown as Parameters<typeof elementValues>[0]
    const out = buildPayrollExport({ year: 2026, month: 11, lines: [line], codes: { NORMAL_HOURS: "HN", COMPLEMENTARY_HOURS: "HC10" }, numbers: new Map([["e1", "7"]]) })
    assert.deepEqual(out.missingCodes, ["COMPLEMENTARY_25"])
    assert.equal(out.rows, 2)
  })
})

describe("câblage", () => {
  it("écran du rapport : part à 25 % et alerte dixième / tiers ; règle dite", () => {
    const view = read("src/components/hr-hours/HoursReportView.tsx")
    assert.match(view, /dont \{fmtMinutes\(r\.complementary25Minutes\)\} à 25 %/)
    assert.match(view, /Au-delà du tiers : \$\{r\.complementaryOverThirdWeeks\} sem\.[\s\S]*Au-delà du dixième : \$\{r\.complementaryOverTenthWeeks\} sem\./)
    assert.match(view, /\{rulesSentence\(rules\)\}/) // lot 23 : la règle dite dépend de la convention
  })
  it("pré-paie : part à 25 % et alerte ; règle dite", () => {
    const page = read("src/app/(dashboard)/pre-paie/[periodId]/page.tsx")
    assert.match(page, /dont \{hoursDecimal\(l\.hours\?\.complementary25Minutes \?\? 0\)\} à 25 %/)
    assert.match(page, /Au-delà du dixième : \{l\.hours\?\.complementaryOverTenthWeeks\} sem\./)
    assert.doesNotMatch(page, /sans contrôle de leur plafond ni de leur majoration/)
  })
  it("migration : elle suit celle du lot 18 ; une seule contrainte élargie ; liste en base = liste du code", () => {
    const dirs = readdirSync("prisma/migrations").filter((d) => /^\d{14}_/.test(d)).sort()
    const own = "20261220090000_hr_payroll_complementary_25"
    assert.equal(dirs[dirs.indexOf(own) - 1], "20261219090000_hr_staff_message_attachments")
    const sql = read(`prisma/migrations/${own}/migration.sql`).split("\n").filter((l) => !l.startsWith("--")).join("\n")
    assert.deepEqual([...new Set([...sql.matchAll(/ALTER TABLE "([a-z_]+)"/g)].map((m) => m[1]))], ["payroll_export_codes"])
    assert.doesNotMatch(sql, /CREATE TABLE|DROP TABLE|ADD COLUMN|DROP COLUMN|ALTER COLUMN|RENAME|TRUNCATE|\bINSERT\b|DELETE FROM|\bUPDATE "/)
    const list = /"element" IN \(([^)]+)\)/.exec(sql)?.[1].split(",").map((s) => s.trim().replace(/'/g, ""))
    const before = /"element" IN \(([^)]+)\)/.exec(read("prisma/migrations/20261217090000_hr_payroll_holiday_hours/migration.sql"))?.[1].split(",").map((s) => s.trim().replace(/'/g, "")) ?? []
    assert.ok(before.length === 14 && before.every((e) => (list ?? []).includes(e)))
    assert.deepEqual(list, [...PAYROLL_ELEMENTS])
  })
})
