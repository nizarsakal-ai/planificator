// Accueil « la journée d'abord » : règles de la liste « À régler », phrase du bandeau et lecture filtrée par société.
import assert from "node:assert/strict"
import { describe, it } from "node:test"
import type { PrismaClient } from "@prisma/client"
import { buildTodoItems, loadTodayRows, todayLead, type TodayRow } from "@/lib/dashboard/today-board"

const row = (over: Partial<TodayRow> = {}): TodayRow => ({
  id: "a1", worksiteId: "w1", worksiteName: "Barnums", address: null, teamName: "Équipe A", people: 3,
  status: "CONFIRMED", vehicle: "Crafter · AA-111-AA", ...over,
})
const rien = { today: [], pendingAbsences: 0, housing: null, hr: null }

describe("À régler", () => {
  it("rien à signaler : liste vide", () => {
    assert.deepEqual(buildTodoItems({ ...rien, today: [row()], hr: { attendance: 0, attendanceDay: null, deadlines: null, replacements: 0 } }), [])
  })

  it("réunit toutes les alertes de l'ancien accueil, avec leur page", () => {
    const items = buildTodoItems({
      today: [row({ vehicle: null })], pendingAbsences: 2,
      housing: { teamsWithoutHousing: 1, staysToCheck: 3, horizonDays: 14 },
      hr: { attendance: 4, attendanceDay: "2026-12-28", deadlines: 1, replacements: 2 },
    })
    assert.deepEqual(items.map((i) => [i.text, i.href]), [
      ["1 équipe sans véhicule", "/vehicules"],
      ["2 créneaux à remplacer", "/planning-horaire/remplacements"],
      ["1 équipe sans logement", "/logements"],
      ["3 séjours à vérifier", "/logements"],
      ["2 absences à valider", "/absences"],
      ["4 présences à valider", "/planning-horaire/presences/2026-12-28"],
      ["1 échéance proche", "/planning-horaire/echeances"],
    ])
  })

  it("une affectation refusée ne réclame pas de véhicule", () => {
    assert.deepEqual(buildTodoItems({ ...rien, today: [row({ vehicle: null, status: "REFUSED" })] }), [])
  })
})

describe("phrase du bandeau", () => {
  it("compte les chantiers distincts, sans les refus", () => {
    const today = [row(), row({ id: "a2", teamName: "Équipe B" }), row({ id: "a3", worksiteId: "w2" }), row({ id: "a4", worksiteId: "w3", status: "REFUSED" })]
    assert.equal(todayLead(today, 1), "2 chantiers aujourd'hui · 1 point à régler")
    assert.equal(todayLead([], 0), "Aucun chantier aujourd'hui · rien à régler")
  })
})

describe("lecture des chantiers du jour", () => {
  it("filtre par société et par jour, ignore un véhicule archivé ou inactif", async () => {
    const day = new Date("2026-12-31T00:00:00.000Z")
    let where: unknown
    const base = { status: "PENDING", worksite: { id: "w1", name: "Barnums", address: "Rouen" } }
    const truck = { matricule: "AA-111-AA", marque: "Volkswagen", modele: "Crafter", active: true, archivedAt: null }
    const db = { assignment: { findMany: async (args: { where: unknown }) => {
      where = args.where
      return [
        { ...base, id: "a1", team: { name: "A", truck, _count: { members: 5 } }, _count: { employeeAssignments: 3 } },
        { ...base, id: "a2", team: { name: "B", truck: { ...truck, archivedAt: day }, _count: { members: 4 } }, _count: { employeeAssignments: 0 } },
        { ...base, id: "a3", team: { name: "C", truck: { ...truck, active: false }, _count: { members: 1 } }, _count: { employeeAssignments: 0 } },
      ]
    } } } as unknown as PrismaClient
    const rows = await loadTodayRows(db, "soc_1", day)
    assert.deepEqual(where, { date: day, worksite: { companyId: "soc_1", status: { not: "CANCELLED" } } })
    assert.deepEqual(rows.map((r) => [r.people, r.vehicle]), [[3, "Volkswagen Crafter · AA-111-AA"], [4, null], [1, null]])
  })
})
