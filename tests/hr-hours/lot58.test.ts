/**
 * Heures RH, lot 58 — à l'enregistrement d'un créneau : travail de nuit, temps partiel et 1er mai, comme les repères de
 * la semaine ; message tenu sous la limite d'affichage. Tests purs et de câblage.
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import { fitFlash, legalAlerts, mayDayShifts, nightAlerts, partTimeAlerts, partTimeSplitAlerts, shiftLegalWarning, type TimedShift } from "@/lib/hr-hours/legal-limits.core"

const H = 3_600_000
const t = (day: string, hour: number) => Date.parse(`${day}T00:00:00Z`) + hour * H
const shift = (id: string, day: string, from: number, to: number, breakMinutes = 30, employeeId = "e1"): TimedShift =>
  ({ id, employeeId, day, startMs: t(day, from), endMs: t(day, to), workMinutes: (to - from) * 60 - breakMinutes, breakMinutes })
const bounds = { fromMs: t("2026-12-14", 0), toMs: t("2026-12-21", 0) }
const warn = (week: TimedShift[], id: string, extra: Parameters<typeof shiftLegalWarning>[4]) => shiftLegalWarning(legalAlerts(week, [], bounds), week, id, [], extra)

describe("travail de nuit", () => {
  it("travailleur de nuit, journée de plus de 8 h : signalée", () => {
    const week = [shift("a", "2026-12-14", 14, 23), shift("b", "2026-12-15", 18, 23)]
    const night = nightAlerts(week, new Map([["a", 180], ["b", 180]]))
    assert.match(warn(week, "a", { night }) ?? "", /plus de 8 h ce jour pour un travailleur de nuit/)
  })
  it("une seule nuit dans la semaine : rien", () => {
    const week = [shift("a", "2026-12-14", 14, 23)]
    assert.equal(warn(week, "a", { night: nightAlerts(week, new Map([["a", 180]])) }), null)
  })
})

describe("temps partiel", () => {
  it("plafond des heures complémentaires dépassé (contrat 20 h, 25 h prévues)", () => {
    const week = [shift("a", "2026-12-14", 8, 13, 0), shift("b", "2026-12-15", 8, 13, 0), shift("c", "2026-12-16", 8, 13, 0), shift("d", "2026-12-17", 8, 13, 0), shift("e", "2026-12-18", 8, 13, 0)]
    const partTime = partTimeAlerts([{ employeeId: "e1", plannedMinutes: 25 * 60, contractWeeklyMinutes: 20 * 60 }])
    assert.match(warn(week, "a", { partTime }) ?? "", /plafond des heures complémentaires dépassé/)
  })
  it("temps partiel planifié 35 h ou plus", () => {
    const week = [shift("a", "2026-12-14", 8, 16)]
    const partTime = partTimeAlerts([{ employeeId: "e1", plannedMinutes: 35 * 60, contractWeeklyMinutes: 30 * 60 }])
    assert.match(warn(week, "a", { partTime }) ?? "", /temps partiel planifié 35 h ou plus/)
  })
  it("coupure de plus de 2 h dans la journée", () => {
    const week = [shift("a", "2026-12-14", 8, 11, 0), shift("b", "2026-12-14", 15, 18, 0)]
    const split = partTimeSplitAlerts(week, new Set(["e1"]))
    assert.match(warn(week, "b", { split }) ?? "", /coupure de temps partiel hors règle/)
  })
  it("temps plein : pas de repère de temps partiel", () => {
    const week = [shift("a", "2026-12-14", 8, 11, 0), shift("b", "2026-12-14", 15, 18, 0)]
    assert.equal(warn(week, "b", { split: partTimeSplitAlerts(week, new Set()), partTime: partTimeAlerts([{ employeeId: "e1", plannedMinutes: 6 * 60, contractWeeklyMinutes: 35 * 60 }]) }), null)
  })
})

describe("1er mai", () => {
  it("créneau du 1er mai signalé", () => {
    const week = [shift("m", "2027-05-01", 8, 12)]
    assert.match(warn(week, "m", { mayDay: mayDayShifts(week) }) ?? "", /1er mai chômé/)
  })
})

describe("limite d'affichage", () => {
  it("message court : inchangé", () => {
    assert.equal(fitFlash("Créneau ajouté."), "Créneau ajouté.")
  })
  it("message trop long : coupé à une limite entière, 300 caractères au plus", () => {
    const long = `Créneau ajouté. Limites légales : ${Array.from({ length: 20 }, (_, i) => `limite numéro ${i}`).join(" ; ")}.`
    const out = fitFlash(long)
    assert.ok(out.length <= 300)
    assert.match(out, /limite numéro \d+ …$/)
  })
})

describe("câblage", () => {
  const act = readFileSync("src/lib/actions/hr-hours.actions.ts", "utf8")
  const svc = readFileSync("src/lib/hr-hours/legal-limits.service.ts", "utf8")
  it("action : message tenu sous la limite", () => {
    assert.match(act, /fitFlash\(\[okMessage, warning, legal\]\.filter\(Boolean\)\.join\(" "\)\)/)
  })
  it("service : contrat du seul salarié, borné à la société ; règles de la société", () => {
    assert.match(svc, /where: \{ companyId, employeeId: placed\.employeeId, startDate: \{ lte: sunday \}/)
    assert.match(svc, /getHoursRules\(db, companyId\)/)
    assert.match(svc, /placed\.shiftId, after, extra\)/)
  })
})
