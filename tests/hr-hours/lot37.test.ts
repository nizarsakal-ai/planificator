/**
 * Heures RH, lot 37 — temps partiel dans le planning de la semaine : heures complémentaires au-delà du plafond
 * (dixième, ou tiers selon la règle de la société) et temps partiel planifié 35 h ou plus. Information seule.
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import { complementaryCapMinutes, legalAlerts, legalAlertsLabel, partTimeAlerts } from "@/lib/hr-hours/legal-limits.core"
import { LEGAL_HOURS_RULES, type HoursRules } from "@/lib/hr-hours/hours-rules.core"

const read = (p: string) => readFileSync(p, "utf8")
const THIRD: HoursRules = { ...LEGAL_HOURS_RULES, complementaryCap: "THIRD" }
const week = (plannedMinutes: number, contractWeeklyMinutes: number | null, employeeId = "e1") => ({ employeeId, plannedMinutes, contractWeeklyMinutes })

describe("plafond des heures complémentaires", () => {
  it("contrat de 20 h : plafond de 2 h (dixième) ou 6 h 40 (tiers)", () => {
    assert.equal(complementaryCapMinutes(20 * 60), 120)
    assert.equal(complementaryCapMinutes(20 * 60, THIRD), 400)
  })
  it("22 h planifiées sur 20 h : non ; 22 h 01 : signalé avec le plafond", () => {
    assert.equal(partTimeAlerts([week(22 * 60, 20 * 60)]).overCap.size, 0)
    assert.deepEqual([...partTimeAlerts([week(22 * 60 + 1, 20 * 60)]).overCap], [["e1", 120]])
  })
  it("règle du tiers : 26 h sur 20 h passe, 26 h 41 non", () => {
    assert.equal(partTimeAlerts([week(26 * 60, 20 * 60)], THIRD).overCap.size, 0)
    assert.deepEqual([...partTimeAlerts([week(26 * 60 + 41, 20 * 60)], THIRD).overCap], [["e1", 400]])
  })
  it("temps plein, sans contrat ou sans heure planifiée : rien", () => {
    const r = partTimeAlerts([week(45 * 60, 35 * 60), week(30 * 60, null, "e2"), week(0, 20 * 60, "e3"), week(50 * 60, 39 * 60, "e4")])
    assert.equal(r.overCap.size, 0)
    assert.equal(r.fullTime.size, 0)
  })
})

describe("temps partiel porté à 35 h", () => {
  it("34 h 59 sur 34 h : non ; 35 h : signalé même sous le plafond", () => {
    assert.equal(partTimeAlerts([week(35 * 60 - 1, 34 * 60)]).fullTime.size, 0)
    const r = partTimeAlerts([week(35 * 60, 34 * 60)])
    assert.deepEqual([...r.fullTime], ["e1"])
    assert.equal(r.overCap.size, 0)
  })
  it("les deux à la fois : 36 h sur 20 h", () => {
    const r = partTimeAlerts([week(36 * 60, 20 * 60)])
    assert.deepEqual([...r.fullTime], ["e1"])
    assert.deepEqual([...r.overCap.keys()], ["e1"])
  })
})

describe("bandeau", () => {
  it("les deux règles sont dites, au pluriel si besoin ; sans temps partiel le bandeau ne change pas", () => {
    const p = partTimeAlerts([week(36 * 60, 20 * 60), week(25 * 60, 20 * 60, "e2")])
    const label = legalAlertsLabel(legalAlerts([]), p) ?? ""
    assert.match(label, /2 salariés à temps partiel au-delà du plafond des heures complémentaires/)
    assert.match(label, /1 salarié à temps partiel planifié 35 h ou plus/)
    assert.equal(legalAlertsLabel(legalAlerts([]), partTimeAlerts([])), null)
    assert.equal(legalAlertsLabel(legalAlerts([])), null)
  })
})

describe("câblage", () => {
  const view = read("src/components/hr-hours/WeekPlanningView.tsx")
  it("le planning lit la règle de la société et affiche les deux repères", () => {
    assert.match(view, /const rules = comfort \? await getHoursRules\(prisma, ctx\.companyId\) : null/)
    assert.match(view, /partTimeAlerts\(v\.employees\.map/)
    assert.match(view, /legalAlertsLabel\(legal, partTime(, night)?(, split)?(, mayDay)?\)/)
    assert.match(view, />Complémentaires au-delà du plafond</)
    assert.match(view, />Temps partiel à 35 h ou plus</)
  })
  it("la ligne et l'alerte lisent le même contrat", () => {
    assert.match(view, /const contract = contractOf\(e\.id\)/)
    assert.match(view, /contractWeeklyMinutes: contractOf\(e\.id\)\?\.weeklyMinutes \?\? null/)
  })
})
