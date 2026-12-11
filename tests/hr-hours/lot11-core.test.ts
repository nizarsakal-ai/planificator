/** Heures RH, lot 11 : logique pure — heures complémentaires des temps partiels, courrier de rappel d'échéance. */
import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { LEGAL_WEEK_MINUTES, buildHoursReport, parseDay, splitWeekExtra, type ContractLike, type ShiftLike } from "@/lib/hr-hours/hr-hours.core"
import { LINKABLE_DOCUMENT_STATUSES, reminderEmail, reminderTexts } from "@/lib/hr-hours/comfort.core"
import { computeHoursDetail, elementValues, ELEMENT_LABEL, PAYROLL_ELEMENTS } from "@/lib/payroll-prep/payroll-detail.core"
import { isHrDeadlineEmailEnabled } from "@/lib/hr-hours/hr-deadline-email-feature-flag"

const day = (s: string) => parseDay(s) as Date
const h = (n: number) => n * 60
const TZ = "Europe/Paris"
const contract = (weeklyHours: number): ContractLike => ({ id: "c1", employeeId: "e1", type: "CDI", startDate: day("2026-01-01"), endDate: null, weeklyMinutes: h(weeklyHours), hourlyRateCents: null, monthlyBaseCents: null })
// Novembre 2026 est à l'heure d'hiver (UTC+1) : 8 h locale = 7 h UTC.
const shift = (d: string, startHour: number, endHour: number): ShiftLike => ({ id: `${d}-${startHour}`, employeeId: "e1", startAt: new Date(`${d}T${String(startHour - 1).padStart(2, "0")}:00:00Z`), endAt: new Date(`${d}T${String(endHour - 1).padStart(2, "0")}:00:00Z`), breakMinutes: 0 })
const week = (hoursPerDay: number) => ["02", "03", "04", "05", "06"].map((n) => shift(`2026-11-${n}`, 8, 8 + hoursPerDay))

describe("heures d'une semaine au-delà du contrat", () => {
  it("35 h légales", () => assert.equal(LEGAL_WEEK_MINUTES, 2100))
  it("contrat à 35 h ou plus : tout dépassement est supplémentaire, comme avant ce lot", () => {
    assert.deepEqual(splitWeekExtra(h(45), h(35)), { complementaryMinutes: 0, overtimeMinutes: h(10) })
    assert.deepEqual(splitWeekExtra(h(45), h(39)), { complementaryMinutes: 0, overtimeMinutes: h(6) })
    assert.deepEqual(splitWeekExtra(h(35), h(35)), { complementaryMinutes: 0, overtimeMinutes: 0 })
    assert.deepEqual(splitWeekExtra(h(37), h(39)), { complementaryMinutes: 0, overtimeMinutes: 0 }, "sous un contrat de 39 h : rien")
  })
  it("temps partiel : complémentaires jusqu'à 35 h, supplémentaires au-delà", () => {
    assert.deepEqual(splitWeekExtra(h(20), h(20)), { complementaryMinutes: 0, overtimeMinutes: 0 })
    assert.deepEqual(splitWeekExtra(h(15), h(20)), { complementaryMinutes: 0, overtimeMinutes: 0 }, "sous le contrat : rien")
    assert.deepEqual(splitWeekExtra(h(30), h(20)), { complementaryMinutes: h(10), overtimeMinutes: 0 })
    assert.deepEqual(splitWeekExtra(h(35), h(20)), { complementaryMinutes: h(15), overtimeMinutes: 0 })
    assert.deepEqual(splitWeekExtra(h(40), h(20)), { complementaryMinutes: h(15), overtimeMinutes: h(5) })
    assert.deepEqual(splitWeekExtra(2101, 2099), { complementaryMinutes: 1, overtimeMinutes: 1 }, "à la minute près")
  })
  it("le total se retrouve toujours : contrat + complémentaires + supplémentaires", () => {
    for (const weekly of [0, 600, 1200, 2099, 2100, 2340]) for (const total of [0, 599, 1200, 2100, 2101, 3000]) {
      const s = splitWeekExtra(total, weekly)
      assert.equal(Math.min(total, weekly) + s.complementaryMinutes + s.overtimeMinutes, total, `${total} / ${weekly}`)
      assert.ok(s.complementaryMinutes >= 0 && s.overtimeMinutes >= 0)
    }
  })
})

describe("rapport d'heures", () => {
  const report = (weeklyHours: number, hoursPerDay: number) => buildHoursReport({
    employees: [{ id: "e1", firstName: "Ana", lastName: "Martin", jobTitle: null }], contracts: [contract(weeklyHours)], shifts: week(hoursPerDay), timeclocks: [],
    from: day("2026-11-01"), to: day("2026-11-30"), timeZone: TZ,
  })[0]
  it("temps partiel de 20 h, 30 h prévues : 20 h normales, 10 h complémentaires, aucune supplémentaire", () => {
    const r = report(20, 6)
    assert.deepEqual([r.plannedMinutes, r.normalMinutes, r.complementaryMinutes, r.overtimeMinutes], [h(30), h(20), h(10), 0])
  })
  it("temps partiel de 20 h, 40 h prévues : 15 h complémentaires puis 5 h supplémentaires", () => {
    const r = report(20, 8)
    assert.deepEqual([r.plannedMinutes, r.normalMinutes, r.complementaryMinutes, r.overtimeMinutes], [h(40), h(20), h(15), h(5)])
  })
  it("temps plein : aucune heure complémentaire, heures supplémentaires inchangées", () => {
    const r = report(35, 9)
    assert.deepEqual([r.plannedMinutes, r.normalMinutes, r.complementaryMinutes, r.overtimeMinutes], [h(45), h(35), 0, h(10)])
  })
  it("sans contrat : ni complémentaire ni supplémentaire", () => {
    const r = buildHoursReport({ employees: [{ id: "e1", firstName: "Ana", lastName: "Martin", jobTitle: null }], contracts: [], shifts: week(9), timeclocks: [], from: day("2026-11-01"), to: day("2026-11-30"), timeZone: TZ })[0]
    assert.deepEqual([r.normalMinutes, r.complementaryMinutes, r.overtimeMinutes], [h(45), 0, 0])
  })
})

describe("pré-paie", () => {
  const seg = (d: string, startHour: number, endHour: number) => ({ employeeId: "e1", day: d, startAt: new Date(`${d}T${String(startHour - 1).padStart(2, "0")}:00:00Z`), endAt: new Date(`${d}T${String(endHour - 1).padStart(2, "0")}:00:00Z`) })
  const worked = (hoursPerDay: number) => ["02", "03", "04", "05", "06"].map((n) => seg(`2026-11-${n}`, 8, 8 + hoursPerDay))
  const weekly = (weeklyHours: number) => [{ employeeId: "e1", startDate: day("2026-01-01"), endDate: null, weeklyMinutes: h(weeklyHours) }]
  it("temps partiel : les heures entre le contrat et 35 h ne sont plus comptées à 25 %", () => {
    assert.deepEqual(computeHoursDetail(2026, 11, worked(6), weekly(20), TZ).get("e1"), { normalMinutes: h(20), complementaryMinutes: h(10), overtime25Minutes: 0, overtime50Minutes: 0, nightMinutes: 0, holidayMinutes: 0, complementary25Minutes: h(8), complementaryOverTenthWeeks: 1, complementaryOverThirdWeeks: 1 }) // lot 22 : au-delà du dixième (2 h) à 25 %
  })
  it("temps partiel au-delà de 35 h : complémentaires, puis 8 h à 25 %, puis 50 %", () => {
    const d = computeHoursDetail(2026, 11, worked(9), weekly(20), TZ).get("e1") // 45 h
    assert.deepEqual(d, { normalMinutes: h(20), complementaryMinutes: h(15), overtime25Minutes: h(8), overtime50Minutes: h(2), nightMinutes: 0, holidayMinutes: 0, complementary25Minutes: h(13), complementaryOverTenthWeeks: 1, complementaryOverThirdWeeks: 1 }) // lot 23 : au-delà du tiers aussi
  })
  it("élément d'export : libellé, place dans la liste, valeur ; absent si nul ou si la période date d'avant ce lot", () => {
    assert.equal(PAYROLL_ELEMENTS[1], "COMPLEMENTARY_HOURS")
    assert.equal(ELEMENT_LABEL.COMPLEMENTARY_HOURS, "Heures complémentaires à 10 % (temps partiel)") // lot 22 : la part à 25 % a son propre élément
    const base = { employeeId: "e1", name: "Martin Ana", workedMinutes: 0, workedDays: 0, absenceDays: { VACATION: 0, SICK: 0, UNPAID: 0, TRAINING: 0, OTHER: 0 }, bonusCents: "0", expenseCents: "0" }
    assert.deepEqual(elementValues({ ...base, hours: { normalMinutes: 1200, complementaryMinutes: 90, overtime25Minutes: 0, overtime50Minutes: 0, nightMinutes: 0 } }), [{ element: "NORMAL_HOURS", value: "20,00" }, { element: "COMPLEMENTARY_HOURS", value: "1,50" }])
    assert.deepEqual(elementValues({ ...base, hours: { normalMinutes: 1200, overtime25Minutes: 0, overtime50Minutes: 0, nightMinutes: 0 } }), [{ element: "NORMAL_HOURS", value: "20,00" }], "ancienne période : pas de champ, pas de ligne")
  })
})

describe("courrier de rappel d'échéance", () => {
  const texts = reminderTexts(7, 7, "Léo Petit", "Titre de séjour", "2026-12-20")
  it("sujet = titre de la notification ; lien vers les échéances ; document suivi rappelé s'il existe", () => {
    const mail = reminderEmail(texts, "Titre de séjour 2026", "https://app.example.test/")
    assert.equal(mail.subject, "Échéance dans 7 jours — Léo Petit")
    assert.match(mail.html, /Titre de séjour : 20\/12\/2026/)
    assert.match(mail.html, /Document suivi : Titre de séjour 2026/)
    assert.match(mail.html, /href="https:\/\/app\.example\.test\/planning-horaire\/echeances"/, "une seule barre oblique")
    assert.doesNotMatch(reminderEmail(texts, null, "https://app.example.test").html, /Document suivi/)
  })
  it("tout texte saisi est échappé", () => {
    const mail = reminderEmail({ title: `<b>x</b> & "y"`, message: "<script>alert(1)</script>" }, `<img src=x onerror='a'>`, "https://app.example.test")
    assert.doesNotMatch(mail.html, /<script|<img|<b>/)
    assert.match(mail.html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/)
    assert.match(mail.html, /&lt;img src=x onerror=&#39;a&#39;&gt;/)
    assert.equal(mail.subject, `<b>x</b> & "y"`, "le sujet est du texte brut, non du HTML")
  })
  it("pièces que l'on peut suivre : celles qui se lisent, jamais un envoi en cours ni une pièce bloquée", () => {
    assert.deepEqual([...LINKABLE_DOCUMENT_STATUSES], ["RECEIVED", "READY", "REVIEWED", "PUBLISHED"])
  })
  it("drapeau : éteint par défaut ; il faut le module, le lot « confort » et le drapeau du courrier", () => {
    assert.equal(isHrDeadlineEmailEnabled({}), false)
    assert.equal(isHrDeadlineEmailEnabled({ HR_DEADLINE_EMAIL_ENABLED: "true" }), false)
    assert.equal(isHrDeadlineEmailEnabled({ HR_HOURS_ENABLED: "true", HR_DEADLINE_EMAIL_ENABLED: "true" }), false)
    assert.equal(isHrDeadlineEmailEnabled({ HR_HOURS_ENABLED: "true", HR_COMFORT_ENABLED: "true", HR_DEADLINE_EMAIL_ENABLED: "1" }), false)
    assert.equal(isHrDeadlineEmailEnabled({ HR_HOURS_ENABLED: "true", HR_COMFORT_ENABLED: "true", HR_DEADLINE_EMAIL_ENABLED: "true" }), true)
  })
})
