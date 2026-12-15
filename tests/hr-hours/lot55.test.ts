/**
 * Heures RH, lot 55 — créneau hors disponibilités signalé dès son enregistrement (ajout ou modification).
 * Tests purs et de câblage.
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import { OUTSIDE_AVAILABILITY_WARNING, shiftAvailabilityWarning } from "@/lib/hr-hours/comfort.core"

// 2026-12-14 est un lundi (weekday 1) ; plages du lundi 8 h – 17 h.
const lundi = [{ weekday: 1, startMinute: 8 * 60, endMinute: 17 * 60 }]

describe("avertissement de disponibilité à l'enregistrement", () => {
  it("créneau dans les plages : pas d'avertissement", () => {
    assert.equal(shiftAvailabilityWarning(lundi, { day: "2026-12-14", startMinute: 9 * 60, lengthMinutes: 4 * 60 }), null)
  })
  it("créneau qui déborde le soir : avertissement", () => {
    assert.equal(shiftAvailabilityWarning(lundi, { day: "2026-12-14", startMinute: 15 * 60, lengthMinutes: 4 * 60 }), OUTSIDE_AVAILABILITY_WARNING)
  })
  it("autre jour sans plage déclarée : avertissement", () => {
    assert.equal(shiftAvailabilityWarning(lundi, { day: "2026-12-15", startMinute: 9 * 60, lengthMinutes: 60 }), OUTSIDE_AVAILABILITY_WARNING)
  })
  it("salarié sans aucune disponibilité déclarée : jamais signalé", () => {
    assert.equal(shiftAvailabilityWarning([], { day: "2026-12-14", startMinute: 22 * 60, lengthMinutes: 8 * 60 }), null)
  })
  it("message court (porté par l'adresse, affiché jusqu'à 300 caractères)", () => {
    assert.ok(`Créneau modifié. ${OUTSIDE_AVAILABILITY_WARNING}`.length < 300)
  })
})

describe("câblage", () => {
  const svc = readFileSync("src/lib/hr-hours/hr-hours.service.ts", "utf8")
  const act = readFileSync("src/lib/actions/hr-hours.actions.ts", "utf8")
  it("le service rend la place du créneau à l'ajout et à la modification", () => {
    assert.match(svc, /placed: placedOf\(created\.id, employee\.id, s, timeZone\)/)
    assert.match(svc, /placed: placedOf\(shift\.id, shift\.employeeId, s, timeZone\)/)
  })
  it("les actions ajoutent l'avertissement, lot confort allumé, sans faire échouer l'enregistrement", () => {
    assert.match(act, /if \(!isHrComfortEnabled\(\)\) return okMessage/)
    assert.match(act, /catch \{\s*return okMessage/)
    assert.match(act, /avecAlerteDisponibilite\(ctx, r\.value\.placed, "Créneau ajouté\."\)/)
    assert.match(act, /avecAlerteDisponibilite\(ctx, r\.value\.placed, "Créneau modifié\."\)/)
  })
})
