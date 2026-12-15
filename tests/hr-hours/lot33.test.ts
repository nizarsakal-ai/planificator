/**
 * Heures RH, lot 33 — créneau placé en dehors des disponibilités déclarées (cas limite F03 de la recon) : information
 * seule dans le planning de la semaine, jamais pour un salarié sans disponibilité déclarée. Tests purs et de câblage.
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import { outsideAvailability, outsideLabel, type Slot } from "@/lib/hr-hours/comfort.core"

const read = (p: string) => readFileSync(p, "utf8")
// 2026-12-14 est un lundi.
const MON: Slot = { weekday: 1, startMinute: 8 * 60, endMinute: 17 * 60 }
const TUE_NIGHT: Slot = { weekday: 2, startMinute: 22 * 60, endMinute: 1440 }
const WED_EARLY: Slot = { weekday: 3, startMinute: 0, endMinute: 6 * 60 }

describe("hors disponibilités", () => {
  it("rien de déclaré : jamais signalé", () => {
    assert.equal(outsideAvailability([], "2026-12-14", 6 * 60, 600), false)
  })
  it("dans la plage : non ; débordement ou autre jour : oui", () => {
    assert.equal(outsideAvailability([MON], "2026-12-14", 9 * 60, 4 * 60), false)
    assert.equal(outsideAvailability([MON], "2026-12-14", 8 * 60, 9 * 60), false)
    assert.equal(outsideAvailability([MON], "2026-12-14", 7 * 60, 3 * 60), true)
    assert.equal(outsideAvailability([MON], "2026-12-14", 16 * 60, 2 * 60), true)
    assert.equal(outsideAvailability([MON], "2026-12-15", 9 * 60, 60), true)
  })
  it("nuit : les deux jours doivent être couverts", () => {
    assert.equal(outsideAvailability([TUE_NIGHT, WED_EARLY], "2026-12-15", 22 * 60, 7 * 60), false)
    assert.equal(outsideAvailability([TUE_NIGHT], "2026-12-15", 22 * 60, 7 * 60), true)
  })
  it("jour illisible ou durée nulle : jamais signalé", () => {
    assert.equal(outsideAvailability([MON], "pas-un-jour", 9 * 60, 60), false)
    assert.equal(outsideAvailability([MON], "2026-12-15", 9 * 60, 0), false)
  })
  it("message au pluriel", () => {
    assert.match(outsideLabel(1), /^1 créneau placé en dehors/)
    assert.match(outsideLabel(3), /^3 créneaux placés en dehors/)
  })
})

describe("câblage", () => {
  it("planning : drapeau du confort, plages des salariés affichés, durée pause comprise", () => {
    const v = read("src/components/hr-hours/WeekPlanningView.tsx")
    assert.match(v, /const slots = comfort \? await availabilityByEmployee\(prisma, ctx\.companyId, v\.employees\.map\(\(e\) => e\.id\)\) : new Map\(\)/)
    assert.match(v, /outsideAvailability\(slots\.get\(s\.employeeId\) \?\? \[\], s\.day, s\.startMinute, s\.workMinutes \+ s\.breakMinutes\)/)
    assert.match(v, />Hors disponibilités</)
  })
  it("service : plages de la société de la session seulement", () => {
    const s = read("src/lib/hr-hours/comfort.service.ts")
    assert.match(s, /db\.employeeAvailability\.findMany\(\{ where: \{ companyId, employeeId: \{ in: \[\.\.\.employeeIds\] \} \}/)
  })
})
