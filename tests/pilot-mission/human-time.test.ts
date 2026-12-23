/**
 * Planificator Pilote, lot S6 : temps humain par société et par mois, estimé d'après les « vérifié » de la file de
 * contrôle. Jeu FICTIF : écart compté sous 10 minutes, forfait de 2 minutes après une pause, opérateurs séparés, mois
 * de Paris, objectif de 30 minutes, affichage.
 * Exécution : `node --import tsx --test tests/pilot-mission/human-time.test.ts`.
 */
import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { formatMinutes, humanTimeByCompany, type CheckFact } from "@/lib/pilot-mission/human-time.core"

const DEC = { year: 2026, month: 12 }
const names = new Map([["g", "GALYA EVENTS"], ["b", "Société B"]])
const at = (iso: string) => new Date(iso)
const check = (companyId: string, iso: string, by = "op1"): CheckFact => ({ companyId, checkedById: by, checkedAt: at(iso) })

describe("humanTimeByCompany", () => {
  it("compte l'écart sous 10 minutes et 2 minutes pour le premier contrôle d'une séance", () => {
    const r = humanTimeByCompany([
      check("g", "2026-12-10T09:00:00Z"), // premier : 2 min
      check("g", "2026-12-10T09:03:00Z"), // 3 min
      check("b", "2026-12-10T09:04:30Z"), // 1 min 30 pour B
      check("g", "2026-12-10T09:30:00Z"), // pause de 25 min : 2 min
    ], names, DEC)
    assert.deepEqual(r.map((t) => [t.companyId, t.checks, t.seconds]), [["g", 3, 420], ["b", 1, 90]])
    assert.equal(r[0].companyName, "GALYA EVENTS")
  })

  it("sépare les opérateurs : l'écart se mesure chez la même personne", () => {
    const r = humanTimeByCompany([check("g", "2026-12-10T09:00:00Z", "op1"), check("g", "2026-12-10T09:01:00Z", "op2")], names, DEC)
    assert.equal(r[0].seconds, 240) // deux premiers contrôles : 2 + 2 min
  })

  it("garde les contrôles du mois de Paris, mais mesure l'écart depuis la veille", () => {
    const r = humanTimeByCompany([
      check("g", "2026-11-30T22:55:00Z"), // 30/11 23 h 55 à Paris : novembre
      check("g", "2026-11-30T23:01:00Z"), // 1er décembre 0 h 01 à Paris : 6 min
    ], names, DEC)
    assert.deepEqual(r.map((t) => [t.checks, t.seconds]), [[1, 360]])
    assert.deepEqual(humanTimeByCompany([check("g", "2027-01-01T08:00:00Z")], names, DEC), [])
  })

  it("signale le dépassement de l'objectif de 30 minutes", () => {
    const list: CheckFact[] = []
    for (let i = 0; i <= 16; i++) list.push(check("g", new Date(Date.UTC(2026, 11, 10, 9, i * 2)).toISOString()))
    const [t] = humanTimeByCompany(list, names, DEC) // 2 + 16 × 2 = 34 min
    assert.equal(t.seconds, 34 * 60)
    assert.equal(t.overTarget, true)
    assert.equal(humanTimeByCompany([check("g", "2026-12-10T09:00:00Z")], names, DEC)[0].overTarget, false)
  })

  it("nomme une société absente de la liste sans planter", () => {
    assert.equal(humanTimeByCompany([check("x", "2026-12-10T09:00:00Z")], names, DEC)[0].companyName, "Société inconnue")
  })
})

describe("formatMinutes", () => {
  it("arrondit à la minute entamée et passe aux heures", () => {
    assert.equal(formatMinutes(0), "0 min")
    assert.equal(formatMinutes(61), "2 min")
    assert.equal(formatMinutes(3900), "1 h 05")
  })
})
