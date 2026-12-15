/**
 * Heures RH, lot 56 — limites légales touchées par un créneau, dites dès son enregistrement (ajout ou modification).
 * Tests purs et de câblage.
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import { legalAlerts, shiftLegalWarning, type TimedShift } from "@/lib/hr-hours/legal-limits.core"
import { OUTSIDE_AVAILABILITY_WARNING } from "@/lib/hr-hours/comfort.core"

const H = 3_600_000
const t = (day: string, hour: number) => Date.parse(`${day}T00:00:00Z`) + hour * H
const shift = (id: string, day: string, from: number, to: number, breakMinutes = 30, employeeId = "e1"): TimedShift =>
  ({ id, employeeId, day, startMs: t(day, from), endMs: t(day, to), workMinutes: (to - from) * 60 - breakMinutes, breakMinutes })
const bounds = { fromMs: t("2026-12-14", 0), toMs: t("2026-12-21", 0) }
const warn = (week: TimedShift[], id: string) => shiftLegalWarning(legalAlerts(week, [], bounds), week, id)

describe("avertissement des limites légales à l'enregistrement", () => {
  it("créneau ordinaire : rien", () => {
    assert.equal(warn([shift("a", "2026-12-14", 8, 16)], "a"), null)
  })
  it("plus de 10 h dans la journée", () => {
    assert.match(warn([shift("a", "2026-12-14", 6, 18)], "a") ?? "", /plus de 10 h ce jour/)
  })
  it("pas de pause de 20 min dès 6 h", () => {
    assert.match(warn([shift("a", "2026-12-14", 8, 15, 0)], "a") ?? "", /pas de pause de 20 min/)
  })
  it("repos de 11 h : signalé sur le créneau enregistré qui prive le lendemain de son repos", () => {
    const week = [shift("soir", "2026-12-14", 14, 23), shift("matin", "2026-12-15", 6, 12)]
    assert.match(warn(week, "soir") ?? "", /moins de 11 h de repos/)
    assert.match(warn(week, "matin") ?? "", /moins de 11 h de repos/)
  })
  it("plus de 48 h et 7 jours dans la semaine", () => {
    const days = ["14", "15", "16", "17", "18", "19", "20"].map((d) => `2026-12-${d}`)
    const week = days.map((d, i) => shift(`s${i}`, d, 8, 16, 30))
    const w = warn(week, "s6") ?? ""
    assert.match(w, /plus de 48 h sur la semaine/)
    assert.match(w, /7 jours sur 7/)
    assert.match(w, /pas de repos de 35 h/)
  })
  it("autre salarié sans effet ; créneau inconnu : rien", () => {
    const week = [shift("a", "2026-12-14", 8, 16), shift("b", "2026-12-14", 6, 18, 30, "e2")]
    assert.equal(warn(week, "a"), null)
    assert.equal(warn(week, "zz"), null)
  })
  it("message complet sous la limite d'affichage (300 caractères)", () => {
    const all = "Limites légales : plus de 10 h ce jour ; moins de 11 h de repos ; pas de pause de 20 min ; plus de 48 h sur la semaine ; 7 jours sur 7 ; pas de repos de 35 h."
    assert.ok(`Créneau modifié. ${OUTSIDE_AVAILABILITY_WARNING} ${all}`.length <= 300)
  })
})

describe("câblage", () => {
  const act = readFileSync("src/lib/actions/hr-hours.actions.ts", "utf8")
  const svc = readFileSync("src/lib/hr-hours/legal-limits.service.ts", "utf8")
  it("action : lecture après l'enregistrement, société de la session, échec sans effet", () => {
    assert.match(act, /legalWarningForShift\(prisma, ctx\.companyId, placed, placed\.timeZone\)/)
    assert.match(act, /\[okMessage, warning, legal\]\.filter\(Boolean\)\.join\(" "\)/)
  })
  it("service : semaine du seul salarié, bornée à la société", () => {
    assert.match(svc, /where: \{ companyId, employeeId: placed\.employeeId, startAt: \{ gte: from, lt: to \} \}/)
  })
})
