/**
 * Heures RH, lot 4 : règles pures de la paie préparée (détail des heures, acomptes, export pour le logiciel de paie) et
 * compatibilité du calcul d'origine de la pré-paie. Données synthétiques uniquement, aucune base.
 */
import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { parseDay } from "@/lib/hr-hours/hr-hours.core"
import { computePrepay, readSnapshot, toCsv, CSV_HEADER, BLOCKING, type PrepayLine } from "@/lib/payroll-prep/prepay.core"
import {
  PAYROLL_DETAIL_ERRORS, PAYROLL_ELEMENTS, advanceMonths, buildPayrollExport, computeHoursDetail, elementValues, isPayrollElement, planAdvance, planCode,
  type WorkedSegment,
} from "@/lib/payroll-prep/payroll-detail.core"

const day = (d: string) => parseDay(d) as Date
const t = (iso: string) => new Date(iso)
/** Aller-retour en heure de Paris d'hiver (UTC+1) : `from` et `to` en heures locales, `to` peut dépasser 24. */
const seg = (employeeId: string, d: string, from: number, to: number): WorkedSegment => ({ employeeId, day: d, startAt: new Date(day(d).getTime() + (from - 1) * 3_600_000), endAt: new Date(day(d).getTime() + (to - 1) * 3_600_000) })
const contract = (employeeId: string, weeklyHours: number, startDate = "2026-01-01", endDate: string | null = null) => ({ employeeId, weeklyMinutes: weeklyHours * 60, startDate: day(startDate), endDate: endDate ? day(endDate) : null })
const TZ = "Europe/Paris"
const line = (over: Partial<PrepayLine> = {}): PrepayLine => ({ employeeId: "e1", name: "Martin Ana", workedMinutes: 0, workedDays: 0, absenceDays: { VACATION: 0, SICK: 0, UNPAID: 0, TRAINING: 0, OTHER: 0 }, bonusCents: "0", expenseCents: "0", ...over })

describe("détail des heures du mois", () => {
  // Novembre 2026 : le 1er est un dimanche ; semaines entières terminées dans le mois : 26/10–1/11, 2–8, 9–15, 16–22, 23–29.
  it("semaine normale : tout en heures normales ; sans pointage, aucune ligne", () => {
    const d = computeHoursDetail(2026, 11, ["02", "03", "04", "05", "06"].map((n) => seg("e1", `2026-11-${n}`, 8, 15)), [contract("e1", 35)], TZ)
    assert.deepEqual(d.get("e1"), { normalMinutes: 2100, overtime25Minutes: 0, overtime50Minutes: 0, nightMinutes: 0, complementaryMinutes: 0, holidayMinutes: 0 })
    assert.equal(d.get("e2"), undefined)
  })
  it("au-delà du contrat : les 8 premières heures à 25 %, les suivantes à 50 %", () => {
    const week = ["02", "03", "04", "05", "06"].map((n) => seg("e1", `2026-11-${n}`, 8, 17)) // 45 h
    assert.deepEqual(computeHoursDetail(2026, 11, week, [contract("e1", 35)], TZ).get("e1"), { normalMinutes: 2100, overtime25Minutes: 480, overtime50Minutes: 120, nightMinutes: 0, complementaryMinutes: 0, holidayMinutes: 0 })
    assert.deepEqual(computeHoursDetail(2026, 11, week, [contract("e1", 39)], TZ).get("e1"), { normalMinutes: 2340, overtime25Minutes: 360, overtime50Minutes: 0, nightMinutes: 0, complementaryMinutes: 0, holidayMinutes: 0 })
  })
  it("sans contrat : aucune heure supplémentaire calculée", () => {
    const week = ["02", "03", "04", "05", "06"].map((n) => seg("e1", `2026-11-${n}`, 8, 17))
    assert.deepEqual(computeHoursDetail(2026, 11, week, [], TZ).get("e1"), { normalMinutes: 2700, overtime25Minutes: 0, overtime50Minutes: 0, nightMinutes: 0, complementaryMinutes: 0, holidayMinutes: 0 })
    assert.deepEqual(computeHoursDetail(2026, 11, week, [contract("e2", 35)], TZ).get("e1")?.overtime25Minutes, 0, "contrat d'un autre salarié ignoré")
  })
  it("semaine à cheval : comptée dans le mois où elle se termine ; les heures du mois précédent ne sont pas des heures du mois", () => {
    const october = ["26", "27", "28", "29", "30"].map((n) => seg("e1", `2026-10-${n}`, 8, 17)) // 45 h, semaine terminée le 1er novembre
    const d = computeHoursDetail(2026, 11, [...october, seg("e1", "2026-11-02", 8, 16)], [contract("e1", 35)], TZ).get("e1")
    assert.deepEqual(d, { normalMinutes: 0, overtime25Minutes: 480, overtime50Minutes: 120, nightMinutes: 0, complementaryMinutes: 0, holidayMinutes: 0 }, "8 h du mois, 10 h supplémentaires de la semaine à cheval : normales bornées à zéro")
    // La semaine du 30 novembre se termine en décembre : ses heures supplémentaires attendent décembre.
    const last = [seg("e1", "2026-11-30", 6, 22)] // 16 h le lundi 30
    assert.deepEqual(computeHoursDetail(2026, 11, last, [contract("e1", 10)], TZ).get("e1"), { normalMinutes: 960, overtime25Minutes: 0, overtime50Minutes: 0, nightMinutes: 60, complementaryMinutes: 0, holidayMinutes: 0 })
    // Lot 11 : contrat de 10 h (temps partiel), 16 h dans la semaine : 6 h complémentaires, aucune supplémentaire.
    const december = computeHoursDetail(2026, 12, last, [contract("e1", 10)], TZ).get("e1")
    assert.deepEqual([december?.complementaryMinutes, december?.overtime25Minutes], [360, 0], "comptées en décembre")
  })
  it("nuit de 21 h à 6 h, y compris après minuit ; plusieurs allers-retours le même jour s'additionnent", () => {
    const d = computeHoursDetail(2026, 11, [seg("e1", "2026-11-09", 20, 27), seg("e1", "2026-11-10", 8, 12), seg("e1", "2026-11-10", 13, 17)], [contract("e1", 35)], TZ).get("e1")
    assert.deepEqual(d, { normalMinutes: 900, overtime25Minutes: 0, overtime50Minutes: 0, nightMinutes: 360, complementaryMinutes: 0, holidayMinutes: 0 })
  })
  it("le contrat en vigueur le dimanche décide ; allers-retours incohérents ignorés", () => {
    const week = ["02", "03", "04", "05", "06"].map((n) => seg("e1", `2026-11-${n}`, 8, 16)) // 40 h
    const d = computeHoursDetail(2026, 11, week, [contract("e1", 35, "2026-01-01", "2026-11-04"), contract("e1", 39, "2026-11-05")], TZ).get("e1")
    assert.equal(d?.overtime25Minutes, 60)
    const odd = [{ employeeId: "e1", day: "2026-11-02", startAt: t("2026-11-02T10:00:00Z"), endAt: t("2026-11-02T09:00:00Z") }, { employeeId: "e1", day: "2026-11-03", startAt: t("2026-11-03T00:00:00Z"), endAt: t("2026-11-03T17:00:00Z") }, { employeeId: "e1", day: "pas-un-jour", startAt: t("2026-11-03T08:00:00Z"), endAt: t("2026-11-03T09:00:00Z") }]
    assert.equal(computeHoursDetail(2026, 11, odd, [], TZ).get("e1"), undefined)
  })
})

describe("calcul d'origine de la pré-paie", () => {
  const emp = [{ id: "e1", firstName: "Ana", lastName: "Martin", active: true }]
  it("plusieurs allers-retours le même jour : minutes additionnées, un seul jour travaillé, un seul signalement", () => {
    const r = computePrepay(2026, 11, {
      employees: emp, variables: [],
      absences: [{ id: "a", employeeId: "e1", type: "SICK", status: "APPROVED", startDate: day("2026-11-03"), endDate: day("2026-11-03") }],
      timeclocks: [
        { employeeId: "e1", date: day("2026-11-03"), checkInAt: t("2026-11-03T07:00:00Z"), checkOutAt: t("2026-11-03T11:00:00Z") },
        { employeeId: "e1", date: day("2026-11-03"), checkInAt: t("2026-11-03T12:00:00Z"), checkOutAt: t("2026-11-03T16:00:00Z") },
        { employeeId: "e1", date: day("2026-11-04"), checkInAt: t("2026-11-04T07:00:00Z"), checkOutAt: t("2026-11-04T15:00:00Z") },
      ],
    })
    assert.deepEqual([r.lines[0].workedMinutes, r.lines[0].workedDays], [960, 2])
    assert.deepEqual(r.anomalies, [{ code: "WORK_ON_ABSENCE", employeeId: "e1", day: "2026-11-03", blocking: false }])
    assert.equal(r.lines[0].hours, undefined, "le calcul d'origine n'ajoute aucun champ du lot 4")
    assert.equal(r.lines[0].advanceCents, undefined)
  })
  it("export CSV d'origine inchangé ; instantané ancien (sans détail) toujours lisible ; acompte en attente bloquant", () => {
    assert.deepEqual(CSV_HEADER, ["Salarié", "Identifiant", "Heures travaillées", "Jours travaillés", "Congés payés (j)", "Maladie (j)", "Sans solde (j)", "Formation (j)", "Autre (j)", "Primes (€)", "Frais (€)"])
    assert.equal(toCsv([line({ workedMinutes: 90, hours: { normalMinutes: 90, overtime25Minutes: 0, overtime50Minutes: 0, nightMinutes: 0 }, advanceCents: "5000" })]).split("\r\n")[1], "Martin Ana;e1;1,50;0;0;0;0;0;0;0,00;0,00")
    assert.ok(readSnapshot({ year: 2026, month: 10, closedOn: "2026-11-02", lines: [line()], warnings: [] }))
    assert.ok(BLOCKING.includes("PENDING_ADVANCE"))
  })
})

describe("acomptes", () => {
  it("saisie valide : mois, montant en centimes, note facultative nettoyée", () => {
    assert.deepEqual(planAdvance({ month: "2026-11", amount: "1 250,50", note: "  avance \u0007 loyer " }), { ok: true, value: { year: 2026, month: 11, amountCents: BigInt(125050), note: "avance   loyer" } })
    assert.deepEqual(planAdvance({ month: "2026-01", amount: "300", note: "" }), { ok: true, value: { year: 2026, month: 1, amountCents: BigInt(30000), note: null } })
  })
  it("refus : mois malformé ou hors bornes, montant nul, négatif, trop précis ou démesuré, note trop longue", () => {
    for (const month of ["", "2026-13", "2026-00", "26-11", "1999-12", "2101-01", "2026-11-01"]) assert.deepEqual(planAdvance({ month, amount: "10", note: "" }), { ok: false, error: PAYROLL_DETAIL_ERRORS.month }, month)
    for (const amount of ["", "0", "-5", "10,999", "abc", "10000000,01"]) assert.equal(planAdvance({ month: "2026-11", amount, note: "" }).ok, false, amount)
    assert.deepEqual(planAdvance({ month: "2026-11", amount: "10", note: "x".repeat(201) }), { ok: false, error: PAYROLL_DETAIL_ERRORS.note })
    assert.equal(planAdvance({ month: "2026-11", amount: "10", note: "x".repeat(200) }).ok, true)
  })
  it("mois proposés : suivant, courant, deux précédents ; passage d'année", () => {
    assert.deepEqual(advanceMonths(day("2026-12-08")), ["2027-01", "2026-12", "2026-11", "2026-10"])
    assert.deepEqual(advanceMonths(day("2027-01-15")), ["2027-02", "2027-01", "2026-12", "2026-11"])
  })
})

describe("export pour le logiciel de paie", () => {
  const full = line({ workedMinutes: 9100, hours: { normalMinutes: 8400, overtime25Minutes: 480, overtime50Minutes: 220, nightMinutes: 90, complementaryMinutes: 60 }, absenceDays: { VACATION: 2, SICK: 0, UNPAID: 0, TRAINING: 0, OTHER: 1 }, bonusCents: "15000", expenseCents: "0", advanceCents: "30000" })
  const codes = Object.fromEntries(PAYROLL_ELEMENTS.map((e, i) => [e, `R${i + 1}`]))
  it("codes et matricules : forme stricte ; vide = effacer", () => {
    assert.deepEqual(planCode("  HS25 ", "x"), { ok: true, value: "HS25" })
    assert.deepEqual(planCode("", "x"), { ok: true, value: null })
    for (const bad of ["a b", "é", "x".repeat(21), "=1+1", "a;b", "a\"b"]) assert.deepEqual(planCode(bad, "x"), { ok: false, error: "x" }, bad)
    assert.ok(isPayrollElement("ADVANCE") && !isPayrollElement("SALARY"))
  })
  it("une ligne par élément non nul : matricule ; code ; valeur ; premier et dernier jour du mois", () => {
    const out = buildPayrollExport({ year: 2026, month: 11, lines: [full], codes, numbers: new Map([["e1", "00042"]]) })
    assert.equal(out.csv, "﻿" + [
      "Matricule;Code;Valeur;Date de début;Date de fin",
      // Lot 22 : COMPLEMENTARY_25 s'insère en 3e position (codes R3) ; les éléments suivants sont décalés d'un rang.
      "00042;R1;140,00;01/11/2026;30/11/2026", "00042;R2;1,00;01/11/2026;30/11/2026", "00042;R4;8,00;01/11/2026;30/11/2026", "00042;R5;3,67;01/11/2026;30/11/2026", "00042;R6;1,50;01/11/2026;30/11/2026",
      "00042;R8;2;01/11/2026;30/11/2026", "00042;R12;1;01/11/2026;30/11/2026", "00042;R13;150,00;01/11/2026;30/11/2026", "00042;R15;300,00;01/11/2026;30/11/2026",
    ].join("\r\n") + "\r\n")
    assert.deepEqual([out.rows, out.missingNumbers, out.missingCodes, out.withoutHours], [9, [], [], false])
    assert.match(buildPayrollExport({ year: 2028, month: 2, lines: [full], codes, numbers: new Map([["e1", "7"]]) }).csv, /01\/02\/2028;29\/02\/2028/, "février bissextile")
  })
  it("rien n'est inventé : élément sans code et salarié sans matricule non exportés, et signalés", () => {
    const other = line({ employeeId: "e2", name: "Petit Léo", bonusCents: "1000" }), idle = line({ employeeId: "e3", name: "Roux Zoé" })
    const out = buildPayrollExport({ year: 2026, month: 11, lines: [full, other, idle], codes: { NORMAL_HOURS: "HN", BONUS: "PR" }, numbers: new Map([["e1", "1"]]) })
    assert.deepEqual(out.csv.trim().split("\r\n").slice(1), ["1;HN;140,00;01/11/2026;30/11/2026", "1;PR;150,00;01/11/2026;30/11/2026"])
    assert.deepEqual(out.missingNumbers, ["Petit Léo"], "le salarié sans aucune valeur n'est pas signalé")
    assert.deepEqual(out.missingCodes, ["COMPLEMENTARY_HOURS", "OVERTIME_25", "OVERTIME_50", "NIGHT_HOURS", "ABS_VACATION", "ABS_OTHER", "ADVANCE"])
    assert.equal(out.withoutHours, true)
  })
  it("période d'avant le lot 4 : aucune heure exportée (pas de détail), absences et primes exportées", () => {
    assert.deepEqual(elementValues(line({ workedMinutes: 600, absenceDays: { VACATION: 0, SICK: 3, UNPAID: 0, TRAINING: 0, OTHER: 0 }, expenseCents: "990" })), [{ element: "ABS_SICK", value: "3" }, { element: "EXPENSE", value: "9,90" }])
    assert.deepEqual(buildPayrollExport({ year: 2026, month: 11, lines: [], codes, numbers: new Map() }).csv, "﻿Matricule;Code;Valeur;Date de début;Date de fin\r\n")
  })
})
