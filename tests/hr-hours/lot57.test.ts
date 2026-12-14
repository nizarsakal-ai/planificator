/**
 * Heures RH, lot 57 — à l'enregistrement d'un créneau : repos de 11 h jusqu'au lundi suivant et moyenne de 44 h sur
 * 12 semaines. Tests purs et de câblage.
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

describe("repos du dimanche au lundi suivant", () => {
  const sunday = shift("dim", "2026-12-20", 14, 23)
  it("lundi suivant à 6 h : moins de 11 h de repos", () => {
    const w = shiftLegalWarning(legalAlerts([sunday], [], bounds), [sunday], "dim", [shift("lun", "2026-12-21", 6, 12)])
    assert.match(w ?? "", /moins de 11 h de repos/)
  })
  it("lundi suivant à 10 h : rien", () => {
    assert.equal(shiftLegalWarning(legalAlerts([sunday], [], bounds), [sunday], "dim", [shift("lun", "2026-12-21", 10, 16)]), null)
  })
  it("créneau du lundi suivant d'un autre salarié : sans effet", () => {
    assert.equal(shiftLegalWarning(legalAlerts([sunday], [], bounds), [sunday], "dim", [shift("lun", "2026-12-21", 6, 12, 30, "e2")]), null)
  })
  it("le repos part de la fin de la journée, pas du créneau enregistré", () => {
    const morning = shift("matin", "2026-12-20", 6, 10, 0), evening = shift("soir", "2026-12-20", 15, 23)
    const week = [morning, evening]
    assert.match(shiftLegalWarning(legalAlerts(week, [], bounds), week, "matin", [shift("lun", "2026-12-21", 7, 12)]) ?? "", /moins de 11 h de repos/)
  })
})

describe("moyenne de 44 h sur 12 semaines", () => {
  const week = [shift("a", "2026-12-14", 8, 16)]
  it("au-delà : signalée", () => {
    const a = legalAlerts(week, [], bounds, new Map([["e1", 45 * 60 * 12]]))
    assert.match(shiftLegalWarning(a, week, "a") ?? "", /plus de 44 h en moyenne sur 12 semaines/)
  })
  it("en deçà : rien", () => {
    assert.equal(shiftLegalWarning(legalAlerts(week, [], bounds, new Map([["e1", 40 * 60 * 12]])), week, "a"), null)
  })
  it("message complet sous la limite d'affichage (300 caractères)", () => {
    const all = "Limites légales : plus de 10 h ce jour ; moins de 11 h de repos ; pas de pause de 20 min ; plus de 48 h sur la semaine ; 7 jours sur 7 ; pas de repos de 35 h ; plus de 44 h en moyenne sur 12 semaines."
    assert.ok(`Créneau modifié. ${OUTSIDE_AVAILABILITY_WARNING} ${all}`.length <= 300)
  })
})

describe("câblage", () => {
  const svc = readFileSync("src/lib/hr-hours/legal-limits.service.ts", "utf8")
  it("service : lundi suivant borné à 11 h, société et seul salarié ; moyenne sur 12 semaines", () => {
    assert.match(svc, /where: \{ companyId, employeeId: placed\.employeeId, startAt: \{ gte: to, lt: new Date\(to\.getTime\(\) \+ MIN_DAILY_REST_MINUTES \* 60_000\) \} \}/)
    assert.match(svc, /workMinutesOverTwelveWeeks\(db, companyId, \[placed\.employeeId\], monday, timeZone\)/)
    assert.match(svc, /placed\.shiftId, after[,)]/)
  })
})
