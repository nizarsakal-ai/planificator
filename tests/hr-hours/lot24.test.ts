/**
 * Heures RH, lot 24 — plage des heures de nuit et jours fériés retenus par la convention collective. Tests purs (saisie,
 * nuit, jours fériés, rapport, pré-paie, libellés, phrase) et de câblage (réglages, action, service, écrans, migration).
 */
import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
import { describe, it } from "node:test"
import { buildHoursReport, nightMinutes, parseDay, type ContractLike, type ShiftLike } from "@/lib/hr-hours/hr-hours.core"
import { ALL_HOLIDAYS_MASK, HOURS_RULES_ERRORS, LEGAL_HOURS_RULES, holidayRetained, isLegalRules, nightWindow, planHoursRules, rulesFromRow, timeRulesSentence, type HoursRules } from "@/lib/hr-hours/hours-rules.core"
import { PUBLIC_HOLIDAY_NAMES, isRetainedHoliday, publicHolidayIndex } from "@/lib/hr-hours/leave.core"
import { computeHoursDetail, elementLabel, ELEMENT_LABEL } from "@/lib/payroll-prep/payroll-detail.core"

const read = (p: string) => readFileSync(p, "utf8")
const TZ = "Europe/Paris"
const day = (s: string) => parseDay(s) as Date
const rules = (r: Partial<HoursRules>): HoursRules => ({ ...LEGAL_HOURS_RULES, ...r })
const base = { cap: "TENTH", complementaryRate: "", overtimeRate: "" }
/** Créneau à l'heure de Paris (hiver : UTC+1). */
const paris = (d: string, startHour: number, minutes: number) => {
  const startAt = new Date(`${d}T00:00:00Z`)
  startAt.setUTCHours(startHour - 1)
  return { startAt, endAt: new Date(startAt.getTime() + minutes * 60_000) }
}
/** Jour de l'An, Fête du Travail, Noël : les seuls jours majorés par certaines conventions. */
const THREE = (1 << 0) | (1 << 2) | (1 << 10)

describe("saisie", () => {
  it("sans plage ni liste, ou plage 21 h – 6 h et les 11 jours cochés : règle légale", () => {
    assert.deepEqual(planHoursRules(base), { ok: true, value: LEGAL_HOURS_RULES })
    assert.deepEqual(planHoursRules({ ...base, nightStart: "1260", nightEnd: "360", holidays: PUBLIC_HOLIDAY_NAMES.map((_, i) => String(i)) }), { ok: true, value: LEGAL_HOURS_RULES })
  })
  it("plage de minuit à 6 h ; trois jours fériés retenus ; aucun coché = aucun jour", () => {
    assert.deepEqual(planHoursRules({ ...base, nightStart: "0", nightEnd: "360", holidays: ["0", "2", "10"] }), { ok: true, value: rules({ nightStartMinute: 0, nightEndMinute: 360, holidayMask: THREE }) })
    assert.deepEqual(planHoursRules({ ...base, holidays: [] }), { ok: true, value: rules({ holidayMask: 0 }) })
  })
  it("refus : plage hors des choix, l'un sans l'autre ; jour férié inconnu", () => {
    for (const [a, b] of [["1140", "360"], ["1260", "480"], ["1260", ""], ["", "360"], ["21h", "6h"], ["90", "360"]]) {
      assert.deepEqual(planHoursRules({ ...base, nightStart: a, nightEnd: b }), { ok: false, error: HOURS_RULES_ERRORS.night }, `${a}-${b}`)
    }
    for (const bad of ["11", "-1", "x"]) assert.deepEqual(planHoursRules({ ...base, holidays: [bad] }), { ok: false, error: HOURS_RULES_ERRORS.holidays }, bad)
  })
  it("ligne en base : valeurs hors bornes → règle légale ; valeurs connues relues", () => {
    const row = { complementaryCap: "TENTH", complementaryRatePct: null, overtimeRatePct: null }
    assert.deepEqual(rulesFromRow({ ...row, nightStartMinute: 1260, nightEndMinute: null, holidayMask: 4096 }), LEGAL_HOURS_RULES)
    assert.deepEqual(rulesFromRow({ ...row, nightStartMinute: 1320, nightEndMinute: 420, holidayMask: THREE }), rules({ nightStartMinute: 1320, nightEndMinute: 420, holidayMask: THREE }))
    assert.deepEqual(rulesFromRow({ ...row, holidayMask: ALL_HOLIDAYS_MASK }), LEGAL_HOURS_RULES)
    assert.equal(isLegalRules(rules({ holidayMask: 0 })), false)
    assert.equal(isLegalRules(rules({ nightStartMinute: 0, nightEndMinute: 360 })), false)
  })
})

describe("nuit et jours fériés", () => {
  it("plage légale par défaut : un créneau de 20 h à 2 h compte 5 h de nuit, comme avant", () => {
    assert.deepEqual(nightWindow(), { startMinute: 1260, endMinute: 360 })
    assert.equal(nightMinutes(paris("2026-11-03", 20, 360), TZ), 300)
  })
  it("plage de minuit à 6 h : seule la partie après minuit compte, même pour un créneau commencé la veille", () => {
    const w = nightWindow(rules({ nightStartMinute: 0, nightEndMinute: 360 }))
    assert.equal(nightMinutes(paris("2026-11-03", 20, 360), TZ, w), 120)
    assert.equal(nightMinutes(paris("2026-11-03", 1, 120), TZ, w), 120)
    assert.equal(nightMinutes(paris("2026-11-03", 8, 480), TZ, w), 0)
  })
  it("plage de 22 h à 7 h", () => {
    const w = nightWindow(rules({ nightStartMinute: 1320, nightEndMinute: 420 }))
    assert.equal(nightMinutes(paris("2026-11-03", 20, 720), TZ, w), 540)
  })
  it("jours fériés : rang de chaque jour ; jours retenus par la convention", () => {
    assert.equal(publicHolidayIndex(day("2026-12-25")), 10)
    assert.equal(publicHolidayIndex(day("2026-07-14")), 6)
    assert.equal(publicHolidayIndex(day("2026-07-15")), -1)
    const r = rules({ holidayMask: THREE })
    assert.equal(isRetainedHoliday(day("2026-05-01"), r), true)
    assert.equal(isRetainedHoliday(day("2026-07-14"), r), false)
    assert.equal(isRetainedHoliday(day("2026-07-14"), LEGAL_HOURS_RULES), true)
    assert.equal(isRetainedHoliday(day("2026-07-14")), true)
    assert.equal(holidayRetained(rules({ holidayMask: 0 }), 0), false)
  })
})

describe("rapport d'heures et pré-paie", () => {
  const contract: ContractLike = { id: "c1", employeeId: "e1", type: "CDI", startDate: day("2026-01-01"), endDate: null, weeklyMinutes: 35 * 60, hourlyRateCents: null, monthlyBaseCents: null }
  const shift = (d: string, startHour: number, minutes: number): ShiftLike => ({ id: d, employeeId: "e1", breakMinutes: 0, ...paris(d, startHour, minutes) })
  const shifts = [shift("2026-12-24", 20, 360), shift("2026-12-08", 9, 240)]
  const report = (r?: HoursRules) => buildHoursReport({
    employees: [{ id: "e1", firstName: "Ana", lastName: "Martin", jobTitle: null }], contracts: [contract], shifts, timeclocks: [],
    from: day("2026-12-01"), to: day("2026-12-31"), timeZone: TZ, rules: r,
    isHoliday: (d) => isRetainedHoliday(day(d), r),
  })[0]
  it("rapport : nuit selon la plage ; jour férié selon les jours retenus", () => {
    assert.deepEqual([report().nightMinutes, report(rules({ nightStartMinute: 0, nightEndMinute: 360 })).nightMinutes], [300, 120])
    // Le 24 décembre n'est pas férié ; Noël (créneau du 25) l'est : ajout d'un créneau ce jour-là.
    shifts.push(shift("2026-12-25", 10, 180), shift("2026-11-11", 10, 60))
    assert.equal(report().holidayMinutes, 300) // lot 60 : 2 h de la nuit du 24 tombent à Noël
    assert.equal(report(rules({ holidayMask: 1 << 9 })).holidayMinutes, 0) // seul le 11 novembre retenu : hors période
    assert.equal(report(rules({ holidayMask: THREE })).holidayMinutes, 300)
  })
  it("pré-paie : mêmes règles ; règles gardées avec le détail de la période", () => {
    const seg = (d: string, startHour: number, minutes: number) => ({ employeeId: "e1", day: d, ...paris(d, startHour, minutes) })
    const segments = [seg("2026-12-24", 20, 360), seg("2026-12-25", 10, 180), seg("2026-12-26", 10, 120)]
    const weekly = [{ employeeId: "e1", startDate: day("2026-01-01"), endDate: null, weeklyMinutes: 35 * 60 }]
    const legal = computeHoursDetail(2026, 12, segments, weekly, TZ).get("e1")
    assert.deepEqual([legal?.nightMinutes, legal?.holidayMinutes], [300, 300])
    const r = rules({ nightStartMinute: 0, nightEndMinute: 360, holidayMask: 1 << 2 })
    const conv = computeHoursDetail(2026, 12, segments, weekly, TZ, r).get("e1")
    assert.deepEqual([conv?.nightMinutes, conv?.holidayMinutes], [120, 0])
    assert.deepEqual(conv?.rules, r)
  })
  it("libellés et phrase : plage et jours dits ; règle légale : textes d'avant", () => {
    assert.equal(elementLabel("NIGHT_HOURS"), ELEMENT_LABEL.NIGHT_HOURS)
    assert.equal(elementLabel("HOLIDAY_HOURS"), ELEMENT_LABEL.HOLIDAY_HOURS)
    const r = rules({ nightStartMinute: 0, nightEndMinute: 360, holidayMask: THREE })
    assert.equal(elementLabel("NIGHT_HOURS", r), "Heures de nuit (minuit – 6 h, votre convention)")
    assert.equal(elementLabel("HOLIDAY_HOURS", r), "Heures travaillées un jour férié (jours retenus par votre convention)")
    assert.equal(timeRulesSentence(LEGAL_HOURS_RULES, PUBLIC_HOLIDAY_NAMES), "Heures de nuit : de 21 h à 6 h (règle légale), pauses non déduites. Jour férié : les 11 jours fériés légaux (métropole).")
    assert.equal(timeRulesSentence(r, PUBLIC_HOLIDAY_NAMES), "Heures de nuit : de minuit à 6 h (votre convention), pauses non déduites. Jour férié : jours retenus par votre convention (Jour de l'An, Fête du Travail, Noël).")
    assert.equal(timeRulesSentence(rules({ holidayMask: 0 }), PUBLIC_HOLIDAY_NAMES).endsWith("Jour férié : aucun jour retenu par votre convention."), true)
  })
})

describe("câblage", () => {
  it("réglages : plage de nuit et cases des jours fériés dans le formulaire des règles", () => {
    const page = read("src/app/(dashboard)/pre-paie/reglages/page.tsx")
    assert.match(page, /name="overtimeRatePct"[\s\S]*name="nightStartMinute"[\s\S]*name="nightEndMinute"[\s\S]*name="holidaysShown" value="1"[\s\S]*name="holiday" value=\{i\} defaultChecked=\{holidayRetained\(rules, i\)\}[\s\S]*Enregistrer les règles/)
    assert.match(page, /\{timeRulesSentence\(rules, PUBLIC_HOLIDAY_NAMES\)\}/)
    const actions = read("src/lib/actions/hr-payroll.actions.ts")
    assert.match(actions, /form\.get\("holidaysShown"\) === "1" \? form\.getAll\("holiday"\)/)
    assert.match(actions, /planHoursRules\(\{ cap: cap \?\? "", complementaryRate: complementaryRate \?\? "x", overtimeRate: overtimeRate \?\? "x", nightStart, nightEnd, holidays(?:, annualQuota)? \}\)/)
  })
  it("service : les trois valeurs enregistrées et relues", () => {
    assert.match(read("src/lib/payroll-prep/payroll-detail.service.ts"), /nightStartMinute: rules\.nightStartMinute, nightEndMinute: rules\.nightEndMinute, holidayMask: rules\.holidayMask, (?:annualOvertimeQuotaHours: rules\.annualOvertimeQuotaHours \?\? null, )?updatedById: ctx\.userId/)
    assert.match(read("src/lib/hr-hours/hours-rules.service.ts"), /nightStartMinute: true, nightEndMinute: true, holidayMask: true/)
  })
  it("calculs, écrans et classeur : règles de la convention appliquées et dites", () => {
    assert.match(read("src/lib/hr-hours/hr-hours.core.ts"), /night \+= night(Work)?Minutes\(s, timeZone, window\)/)
    assert.match(read("src/lib/payroll-prep/payroll-detail.core.ts"), /nightMinutes\(s, timeZone, nightWindow\(rules\)\)[\s\S]*isRetainedHoliday\(x, rules\)/)
    for (const p of ["src/components/hr-hours/HoursReportView.tsx", "src/lib/hr-hours/hours-report-xlsx.ts", "src/app/(dashboard)/pre-paie/[periodId]/page.tsx"]) {
      assert.match(read(p), /timeRulesSentence\(rules, PUBLIC_HOLIDAY_NAMES\)/, p)
      assert.doesNotMatch(read(p), /21 h – 6 h|entre 21 h et 6 h|nuit de 21 h à 6 h/, p)
    }
    assert.match(read("src/app/(dashboard)/pre-paie/[periodId]/page.tsx"), /const rules = rulesFromRow\(rates\)/)
  })
  it("migration : trois colonnes facultatives après le lot 23, bornes en base, rien d'autre modifié", () => {
    const dirs = readdirSync("prisma/migrations").filter((d) => /^\d{14}_/.test(d)).sort()
    const own = "20261222090000_hr_hours_night_holidays"
    const i = dirs.indexOf(own)
    assert.ok(i > 0)
    assert.equal(dirs[i - 1], "20261221090000_hr_hours_convention_rules")
    assert.deepEqual(dirs.slice(i + 1).filter((d) => d.includes("_hr_")), ["20261225090000_hr_signature_attestation", "20261228090000_hr_signature_due_date", "20270101090000_hr_hours_annual_quota"]) // lots 25, 26 et 28 sans migration ; lots 27, 29 et 53 ensuite
    const sql = read(`prisma/migrations/${own}/migration.sql`).split("\n").filter((l) => !l.trim().startsWith("--")).join("\n")
    assert.deepEqual([...new Set([...sql.matchAll(/ALTER TABLE "([a-z_]+)"/g)].map((m) => m[1]))], ["hr_hours_rules"])
    assert.deepEqual([...sql.matchAll(/ADD COLUMN "([A-Za-z]+)" INTEGER;/g)].map((m) => m[1]), ["nightStartMinute", "nightEndMinute", "holidayMask"])
    assert.doesNotMatch(sql, /CREATE TABLE|DROP|ALTER COLUMN|RENAME|TRUNCATE|\bINSERT\b|DELETE FROM|\bUPDATE "|INTEGER NOT NULL|DEFAULT/)
    assert.match(sql, /"nightStartMinute" IS NOT NULL AND "nightEndMinute" IS NOT NULL\s+AND "nightStartMinute" IN \(1200, 1260, 1320, 1380, 0\) AND "nightEndMinute" IN \(300, 360, 420\)/)
    assert.match(sql, /"holidayMask" IS NULL OR "holidayMask" BETWEEN 0 AND 2047/)
    const model = /model HrHoursRules \{[\s\S]*?\n\}/.exec(read("prisma/schema.prisma"))?.[0] ?? ""
    assert.match(model, /nightStartMinute\s+Int\?[\s\S]*nightEndMinute\s+Int\?[\s\S]*holidayMask\s+Int\?/)
  })
})
