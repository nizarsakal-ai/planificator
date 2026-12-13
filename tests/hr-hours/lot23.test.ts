/**
 * Heures RH, lot 23 — règles de la convention collective pour le calcul des heures : plafond des complémentaires porté
 * au tiers, taux unique des complémentaires, taux unique des supplémentaires. Tests purs (saisie, découpage, rapport,
 * pré-paie, libellés) et de câblage (réglages, action, écrans, classeur, migration).
 */
import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
import { describe, it } from "node:test"
import { buildHoursReport, parseDay, splitComplementaryWeek, type ContractLike, type ShiftLike } from "@/lib/hr-hours/hr-hours.core"
import { HOURS_RULES_ERRORS, LEGAL_HOURS_RULES, isLegalRules, planHoursRules, rulesFromRow, rulesSentence, type HoursRules } from "@/lib/hr-hours/hours-rules.core"
import { computeHoursDetail, elementLabel, elementValues, ELEMENT_LABEL, PAYROLL_ELEMENTS } from "@/lib/payroll-prep/payroll-detail.core"

const read = (p: string) => readFileSync(p, "utf8")
const TZ = "Europe/Paris"
const day = (s: string) => parseDay(s) as Date
const h = (n: number) => n * 60
const rules = (r: Partial<HoursRules>): HoursRules => ({ ...LEGAL_HOURS_RULES, ...r })
const contract = (weeklyHours: number): ContractLike => ({ id: "c1", employeeId: "e1", type: "CDI", startDate: day("2026-01-01"), endDate: null, weeklyMinutes: h(weeklyHours), hourlyRateCents: null, monthlyBaseCents: null })
const shift = (d: string, minutes: number): ShiftLike => {
  const startAt = new Date(`${d}T07:00:00Z`)
  return { id: d, employeeId: "e1", startAt, endAt: new Date(startAt.getTime() + minutes * 60_000), breakMinutes: 0 }
}
const DAYS = ["02", "03", "04", "05", "06"].map((n) => `2026-11-${n}`)
const report = (weeklyHours: number, total: number, r?: HoursRules) => buildHoursReport({
  employees: [{ id: "e1", firstName: "Ana", lastName: "Martin", jobTitle: null }], contracts: [contract(weeklyHours)], shifts: DAYS.map((d) => shift(d, total / 5)), timeclocks: [],
  from: day("2026-11-01"), to: day("2026-11-30"), timeZone: TZ, rules: r,
})[0]
const detail = (weeklyHours: number, total: number, r?: HoursRules) =>
  computeHoursDetail(2026, 11, DAYS.map((d) => ({ employeeId: "e1", day: d, startAt: new Date(`${d}T07:00:00Z`), endAt: new Date(new Date(`${d}T07:00:00Z`).getTime() + (total / 5) * 60_000) })), [{ employeeId: "e1", startDate: day("2026-01-01"), endDate: null, weeklyMinutes: h(weeklyHours) }], TZ, r).get("e1")

describe("saisie des règles", () => {
  it("vide : règle légale ; taux de 10 à 100 % ; « % » accepté", () => {
    assert.deepEqual(planHoursRules({ cap: "TENTH", complementaryRate: "", overtimeRate: "" }), { ok: true, value: LEGAL_HOURS_RULES })
    assert.deepEqual(planHoursRules({ cap: "THIRD", complementaryRate: "15", overtimeRate: " 10 % " }), { ok: true, value: { ...LEGAL_HOURS_RULES, complementaryCap: "THIRD", complementaryRatePct: 15, overtimeRatePct: 10 } })
  })
  it("refus : plafond inconnu, taux sous 10 %, au-delà de 100 %, décimal ou texte", () => {
    assert.deepEqual(planHoursRules({ cap: "HALF", complementaryRate: "", overtimeRate: "" }), { ok: false, error: HOURS_RULES_ERRORS.cap })
    for (const bad of ["9", "0", "101", "12,5", "dix", "-10"]) {
      assert.deepEqual(planHoursRules({ cap: "TENTH", complementaryRate: bad, overtimeRate: "" }), { ok: false, error: HOURS_RULES_ERRORS.complementaryRate }, bad)
      assert.deepEqual(planHoursRules({ cap: "TENTH", complementaryRate: "", overtimeRate: bad }), { ok: false, error: HOURS_RULES_ERRORS.overtimeRate }, bad)
    }
  })
  it("ligne en base : absente ou hors bornes → règle légale", () => {
    assert.equal(rulesFromRow(null), LEGAL_HOURS_RULES)
    assert.deepEqual(rulesFromRow({ complementaryCap: "AUTRE", complementaryRatePct: 5, overtimeRatePct: 300 }), LEGAL_HOURS_RULES)
    assert.deepEqual(rulesFromRow({ complementaryCap: "THIRD", complementaryRatePct: 20, overtimeRatePct: null }), { ...LEGAL_HOURS_RULES, complementaryCap: "THIRD", complementaryRatePct: 20, overtimeRatePct: null })
    assert.equal(isLegalRules(LEGAL_HOURS_RULES), true)
    assert.equal(isLegalRules(rules({ complementaryCap: "THIRD" })), false)
  })
  it("phrase dite à l'écran et dans Excel", () => {
    assert.equal(rulesSentence(LEGAL_HOURS_RULES), "Règle légale : heures complémentaires majorées de 10 % jusqu'au dixième de la durée du contrat, de 25 % au-delà ; plafond légal d'un dixième du contrat ; heures supplémentaires à 25 % les 8 premières, 50 % au-delà.")
    assert.equal(rulesSentence({ ...LEGAL_HOURS_RULES, complementaryCap: "THIRD", complementaryRatePct: 15, overtimeRatePct: 10 }), "Règles de votre convention : heures complémentaires majorées de 15 % (taux unique de la convention) ; plafond porté au tiers du contrat par la convention ; heures supplémentaires majorées de 10 % (taux unique de la convention).")
  })
})

describe("découpage d'une semaine", () => {
  it("taux unique : toutes les complémentaires sur la première part", () => {
    assert.deepEqual(splitComplementaryWeek(h(5), h(20), rules({ complementaryRatePct: 15 })), { at10Minutes: h(5), at25Minutes: 0, overTenth: true, overThird: false, overCap: true })
  })
  it("plafond au tiers : au-delà du dixième permis, au-delà du tiers signalé", () => {
    assert.equal(splitComplementaryWeek(h(5), h(20), rules({ complementaryCap: "THIRD" })).overCap, false)
    assert.equal(splitComplementaryWeek(h(7), h(20), rules({ complementaryCap: "THIRD" })).overCap, true)
    assert.equal(splitComplementaryWeek(h(5), h(20), rules({ complementaryCap: "THIRD" })).at25Minutes, h(3)) // majoration légale inchangée
  })
})

describe("rapport d'heures et pré-paie", () => {
  it("rapport : taux unique → plus de part à 25 % ; plafond inchangé dans les compteurs", () => {
    const r = report(20, h(25), rules({ complementaryRatePct: 15 }))
    assert.deepEqual([r.complementaryMinutes, r.complementary25Minutes, r.complementaryOverTenthWeeks, r.complementaryOverThirdWeeks], [h(5), 0, 1, 0])
  })
  it("pré-paie : taux unique des supplémentaires → tout sur la première part ; règles gardées avec le détail", () => {
    const d = detail(35, h(46), rules({ overtimeRatePct: 10 }))
    assert.deepEqual([d?.overtime25Minutes, d?.overtime50Minutes], [h(11), 0])
    assert.deepEqual(d?.rules, { ...LEGAL_HOURS_RULES, overtimeRatePct: 10 })
    const legal = detail(35, h(46))
    assert.deepEqual([legal?.overtime25Minutes, legal?.overtime50Minutes], [h(8), h(3)])
    assert.equal(legal && "rules" in legal, false)
  })
  it("pré-paie : taux unique des complémentaires → un seul élément d'export ; semaines au-delà du tiers comptées", () => {
    const d = detail(20, h(30), rules({ complementaryRatePct: 15, complementaryCap: "THIRD" }))
    assert.deepEqual([d?.complementaryMinutes, d?.complementary25Minutes, d?.complementaryOverTenthWeeks, d?.complementaryOverThirdWeeks], [h(10), 0, 1, 1])
    const line = { employeeId: "e1", name: "Ana", absenceDays: { VACATION: 0, SICK: 0, UNPAID: 0, TRAINING: 0, OTHER: 0 }, hours: d } as unknown as Parameters<typeof elementValues>[0]
    assert.deepEqual(elementValues(line).filter((v) => v.element.startsWith("COMPLEMENTARY")), [{ element: "COMPLEMENTARY_HOURS", value: "10,00" }])
  })
  it("libellés des éléments selon les règles ; règle légale : libellés d'avant", () => {
    for (const e of PAYROLL_ELEMENTS) assert.equal(elementLabel(e), ELEMENT_LABEL[e])
    const r = rules({ complementaryRatePct: 15, overtimeRatePct: 10 })
    assert.equal(elementLabel("COMPLEMENTARY_HOURS", r), "Heures complémentaires à 15 % (taux unique de la convention)")
    assert.equal(elementLabel("COMPLEMENTARY_25", r), "Heures complémentaires à 25 % (non utilisé : taux unique de la convention)")
    assert.equal(elementLabel("OVERTIME_25", r), "Heures supplémentaires à 10 % (taux unique de la convention)")
    assert.equal(elementLabel("OVERTIME_50", r), "Heures supplémentaires à 50 % (non utilisé : taux unique de la convention)")
    assert.equal(elementLabel("NIGHT_HOURS", r), ELEMENT_LABEL.NIGHT_HOURS)
  })
})

describe("câblage", () => {
  it("réglages de la pré-paie : formulaire des règles, action réservée à la pré-paie", () => {
    const page = read("src/app/(dashboard)/pre-paie/reglages/page.tsx")
    assert.match(page, /Règles de votre convention collective/)
    assert.match(page, /action=\{saveHoursRulesAction\}/)
    assert.match(page, /name="complementaryCap"[\s\S]*name="complementaryRatePct"[\s\S]*name="overtimeRatePct"/)
    assert.match(page, /\{elementLabel\(e, rules\)\}/)
    const actions = read("src/lib/actions/hr-payroll.actions.ts")
    assert.match(actions, /export async function saveHoursRulesAction\(a: RetourAction \| FormData, b\?: FormData\) \{\s+const form = formulaireDe\(a, b\)\s+return run\("pre-paie", /)
    assert.match(actions, /const plan = planHoursRules\(/)
    const svc = read("src/lib/payroll-prep/payroll-detail.service.ts")
    assert.match(svc, /tx\.hrHoursRules\.upsert\(\{ where: \{ companyId: ctx\.companyId \}/)
    assert.match(svc, /Règles de la convention collective pour les heures mises à jour\./)
  })
  it("calculs : règles lues pour la société de la session, au rapport et à la pré-paie", () => {
    assert.match(read("src/lib/hr-hours/hours-rules.service.ts"), /findUnique\(\{ where: \{ companyId \}/)
    assert.match(read("src/lib/hr-hours/hr-hours.service.ts"), /const rules = await getHoursRules\(db, companyId\)[\s\S]*isRetainedHoliday\(d, rules\) \}, rules \}\)/)
    assert.match(read("src/lib/payroll-prep/prepay.service.ts"), /safeTimeZone\(settings\?\.timezone\), (?:rules = )?await getHoursRules\(db, companyId\)/)
    assert.match(read("src/app/(dashboard)/planning-horaire/rapport/[mois]/export/route.ts"), /rules: report\.rules/)
  })
  it("écrans et classeur : règle dite ; plafond au tiers : seul le tiers est signalé", () => {
    const view = read("src/components/hr-hours/HoursReportView.tsx")
    assert.match(view, /r\.complementaryOverThirdWeeks > 0 \|\| \(rules\.complementaryCap === "TENTH" && r\.complementaryOverTenthWeeks > 0\)/)
    const page = read("src/app/(dashboard)/pre-paie/[periodId]/page.tsx")
    assert.match(page, /rulesSentence\(rules\)/) // lot 24 : règles complètes relues par rulesFromRow
    assert.match(page, /l\.hours\?\.rules\?\.complementaryCap !== "THIRD"/)
    assert.match(read("src/lib/hr-hours/hours-report-xlsx.ts"), /\$\{rulesSentence\(rules\)\}/)
  })
  it("migration : une table neuve après celle du lot 22, bornes en base, rien d'existant modifié", () => {
    const dirs = readdirSync("prisma/migrations").filter((d) => /^\d{14}_/.test(d)).sort()
    const own = "20261221090000_hr_hours_convention_rules"
    const i = dirs.indexOf(own)
    assert.ok(i > 0)
    assert.equal(dirs[i + 1], "20261222090000_hr_hours_night_holidays") // lot 24 la suit
    assert.equal(dirs[i - 1], "20261220090000_hr_payroll_complementary_25")
    const sql = read(`prisma/migrations/${own}/migration.sql`).split("\n").filter((l) => !l.trim().startsWith("--")).join("\n")
    assert.deepEqual([...sql.matchAll(/CREATE TABLE "([a-z_]+)"/g)].map((m) => m[1]), ["hr_hours_rules"])
    assert.deepEqual([...new Set([...sql.matchAll(/ALTER TABLE "([a-z_]+)"/g)].map((m) => m[1]))], ["hr_hours_rules"])
    assert.doesNotMatch(sql, /DROP|ADD COLUMN|ALTER COLUMN|RENAME|TRUNCATE|\bINSERT\b|DELETE FROM|\bUPDATE "/)
    assert.match(sql, /CHECK \("complementaryCap" IN \('TENTH', 'THIRD'\)\)/)
    assert.match(sql, /CHECK \("complementaryRatePct" IS NULL OR "complementaryRatePct" BETWEEN 10 AND 100\)/)
    assert.match(sql, /CHECK \("overtimeRatePct" IS NULL OR "overtimeRatePct" BETWEEN 10 AND 100\)/)
    assert.match(sql, /ON DELETE RESTRICT ON UPDATE CASCADE/)
  })
})
