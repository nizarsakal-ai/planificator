/**
 * Heures RH, lot 34 — 10 h par jour, 48 h par semaine et 11 h de repos entre deux journées, signalés dans le planning
 * de la semaine (cas limite « dépassement d'heures » du parcours F03). Information seule. Tests purs et de câblage.
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import { legalAlerts, legalAlertsLabel, type TimedShift } from "@/lib/hr-hours/legal-limits.core"

const read = (p: string) => readFileSync(p, "utf8")
const H = 3_600_000
// Instants en UTC simple : le jour passé est celui où le créneau commence.
const at = (day: string, hour: number) => Date.parse(`${day}T00:00:00Z`) + hour * H
const shift = (id: string, day: string, from: number, to: number, pauseMin = 0, employeeId = "e1"): TimedShift => ({
  id, employeeId, day, startMs: at(day, from), endMs: at(day, to), workMinutes: (to - from) * 60 - pauseMin,
})

describe("journée de plus de 10 h", () => {
  it("10 h pile : non ; au-delà, tous les créneaux du jour sont signalés", () => {
    assert.equal(legalAlerts([shift("a", "2026-12-14", 8, 18)]).longDay.size, 0)
    const r = legalAlerts([shift("a", "2026-12-14", 7, 12), shift("b", "2026-12-14", 13, 19)])
    assert.deepEqual([...r.longDay].sort(), ["a", "b"])
  })
  it("la pause n'est pas du travail", () => {
    assert.equal(legalAlerts([shift("a", "2026-12-14", 8, 19, 60)]).longDay.size, 0)
  })
  it("chaque salarié est compté à part", () => {
    assert.equal(legalAlerts([shift("a", "2026-12-14", 8, 14), shift("b", "2026-12-14", 8, 14, 0, "e2")]).longDay.size, 0)
  })
})

describe("repos de 11 h entre deux journées", () => {
  it("fin à 22 h, reprise à 8 h : 10 h de repos, signalé ; reprise à 9 h : non", () => {
    assert.deepEqual([...legalAlerts([shift("a", "2026-12-14", 14, 22), shift("b", "2026-12-15", 8, 12)]).shortRest], ["b"])
    assert.equal(legalAlerts([shift("a", "2026-12-14", 14, 22), shift("b", "2026-12-15", 9, 12)]).shortRest.size, 0)
  })
  it("journée coupée le même jour : pas un repos quotidien", () => {
    assert.equal(legalAlerts([shift("a", "2026-12-14", 7, 11), shift("b", "2026-12-14", 17, 21)]).shortRest.size, 0)
  })
  it("le repos part de la fin la plus tardive de la journée précédente", () => {
    const r = legalAlerts([shift("a", "2026-12-14", 6, 10), shift("b", "2026-12-14", 18, 23), shift("c", "2026-12-15", 7, 12)])
    assert.deepEqual([...r.shortRest], ["c"])
  })
  it("nuit à cheval : mesurée depuis la fin réelle, le lendemain matin", () => {
    // Lundi 22 h → mardi 6 h, puis mardi 15 h : 9 h de repos.
    const night: TimedShift = { id: "n", employeeId: "e1", day: "2026-12-14", startMs: at("2026-12-14", 22), endMs: at("2026-12-15", 6), workMinutes: 480 }
    assert.deepEqual([...legalAlerts([night, shift("b", "2026-12-15", 15, 20)]).shortRest], ["b"])
  })
  it("créneau d'avant la semaine : sert au repos du lundi, jamais signalé ni compté", () => {
    const sunday = shift("dim", "2026-12-13", 15, 23)
    const r = legalAlerts([shift("lun", "2026-12-14", 6, 12)], [sunday])
    assert.deepEqual([...r.shortRest], ["lun"])
    assert.equal(r.longDay.has("dim"), false)
    assert.equal(legalAlerts([], [shift("dim", "2026-12-13", 8, 20)]).longDay.size, 0)
  })
})

describe("semaine de plus de 48 h", () => {
  it("48 h pile : non ; 49 h : le salarié est signalé", () => {
    const days = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19"]
    assert.equal(legalAlerts(days.map((d, i) => shift(`s${i}`, d, 8, 16))).longWeek.size, 0)
    const r = legalAlerts([...days.map((d, i) => shift(`s${i}`, d, 8, 16)), shift("x", "2026-12-20", 8, 9)])
    assert.deepEqual([...r.longWeek], ["e1"])
  })
})

describe("message du bandeau", () => {
  it("rien à signaler : pas de bandeau ; sinon chaque règle est dite, au pluriel si besoin", () => {
    assert.equal(legalAlertsLabel(legalAlerts([])), null)
    const label = legalAlertsLabel(legalAlerts([shift("a", "2026-12-14", 6, 12), shift("b", "2026-12-14", 13, 19), shift("c", "2026-12-15", 1, 3)])) ?? ""
    assert.match(label, /2 créneaux sur une journée de plus de 10 h/)
    assert.match(label, /1 créneau avec moins de 11 h de repos/)
    assert.doesNotMatch(label, /48 h/)
    assert.match(label, /hors dérogation par accord ou convention/)
  })
})

describe("câblage", () => {
  const v = read("src/components/hr-hours/WeekPlanningView.tsx")
  it("calcul derrière le drapeau du confort, avec les créneaux de juste avant la semaine des salariés affichés", () => {
    assert.match(v, /const shown = v\.employees\.map\(\(e\) => e\.id\)/)
    assert.match(v, /const legal = comfort\s+\? legalAlerts\(v\.shifts, await shiftsJustBefore\(prisma, ctx\.companyId, shown, v\.from, v\.timeZone(, MIN_WEEKLY_REST_MINUTES)?\),/)
    assert.match(v, /: legalAlerts\(\[\]\)/)
    assert.match(v, /Journée de plus de 10 h/)
    assert.match(v, /Repos de moins de 11 h/)
    assert.match(v, /legal\.longWeek\.has\(e\.id\)/)
    assert.match(v, /\{legalLabel && \(/)
  })
  it("lecture bornée à la société et aux salariés demandés, aucune écriture", () => {
    const svc = read("src/lib/hr-hours/legal-limits.service.ts")
    assert.match(svc, /where: \{ companyId, employeeId: \{ in: \[\.\.\.employeeIds\] \}, startAt: \{ lt: from \}/)
    assert.doesNotMatch(svc, /\.(create|update|delete|upsert)\w*\(/)
    assert.match(read("src/lib/hr-hours/hr-hours.service.ts"), /startMs: s\.startAt\.getTime\(\), endMs: s\.endAt\.getTime\(\)/)
  })
})
