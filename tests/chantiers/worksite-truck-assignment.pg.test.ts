/**
 * Parcours « affecter le véhicule de l'équipe depuis la fiche chantier » sur PostgreSQL réel (base jetable,
 * données FICTIVES) : équipe en double, camion rattaché à l'homonyme, affectation par la même opération que la
 * page Véhicules, puis véhicule + chauffeur visibles sur le chantier et tournée créable.
 *   WORKSITE_TRUCK_DATABASE_URL=postgresql://postgres@127.0.0.1:55433/v3_tours_test
 */
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { test } from "node:test"
import { PrismaClient } from "@prisma/client"
import { fixture } from "../vehicules/pg/fixtures"
import { handleTruckPatch } from "../../src/lib/vehicules/trucks-api"
import { assignableTrucksFor, worksiteTeamVehicles } from "../../src/lib/chantiers/worksite-vehicles"
import { createTour } from "../../src/lib/vehicules/v3/tour-service"

const value = process.env.WORKSITE_TRUCK_DATABASE_URL
if (!value) throw new Error("WORKSITE_TRUCK_DATABASE_URL requis (base PostgreSQL locale jetable migrée)")
const url = new URL(value)
if (!["127.0.0.1", "localhost"].includes(url.hostname) || !/test/.test(url.pathname)) throw new Error("Base locale de test uniquement")
const db = new PrismaClient({ datasources: { db: { url: value } } })

const patch = (truckId: string, body: unknown, role: string, companyId: string, userId: string) =>
  handleTruckPatch(
    new Request(`http://localhost/api/trucks/${truckId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    truckId,
    { auth: async () => ({ user: { id: userId, role, companyId } }), db } as Parameters<typeof handleTruckPatch>[2],
  )

/** Même lecture que la fiche chantier (src/app/(dashboard)/chantiers/[id]/page.tsx). */
async function worksiteView(companyId: string, worksiteId: string, today: string) {
  const assignments = await db.assignment.findMany({ where: { worksiteId }, include: { team: true } })
  const teamIds = [...new Set(assignments.map((a) => a.teamId))]
  const trucks = await db.truck.findMany({
    where: { companyId, active: true, teamId: { in: teamIds } },
    select: { id: true, matricule: true, marque: true, modele: true, teamId: true, chauffeur: { select: { firstName: true, lastName: true } } },
  })
  return worksiteTeamVehicles({
    assignments: assignments.map((a) => ({ teamId: a.teamId, teamName: a.team.name, date: a.date })),
    trucks: trucks.flatMap((t) => t.teamId ? [{ id: t.id, matricule: t.matricule, marque: t.marque, modele: t.modele, teamId: t.teamId, chauffeurName: t.chauffeur ? `${t.chauffeur.firstName} ${t.chauffeur.lastName}` : null }] : []),
    today,
  })
}

test("équipe en double : le camion est proposé, affecté depuis le chantier, puis visible avec son chauffeur et la tournée se crée", { timeout: 60000 }, async () => {
  const prevV3 = process.env.PLANIFICATOR_VEHICLES_V3_ENABLED
  process.env.PLANIFICATOR_VEHICLES_V3_ENABLED = "true"
  try {
    const f = await fixture(db)
    const c = f.company.id
    const driverUser = await db.user.create({ data: { email: `${randomUUID()}@example.test`, password: "unused", role: "EMPLOYEE", companyId: c } })
    const driver = await db.employee.create({ data: { userId: driverUser.id, companyId: c, role: "EMPLOYEE", firstName: "Chauffeur", lastName: "Fictif" } })
    const leader = await db.employee.findFirstOrThrow({ where: { companyId: c, userId: f.user.id } })
    const teamOld = await db.team.create({ data: { companyId: c, name: "Équipe Test", leaderId: leader.id } })
    const teamPlanned = await db.team.create({ data: { companyId: c, name: "équipe test ", leaderId: leader.id } }) // homonyme (casse, espace)
    const other = await db.truck.create({ data: { companyId: c, matricule: `ZZ-${randomUUID().slice(0, 6)}` } }) // libre

    // Camion rattaché à l'homonyme, chauffeur renseigné : par la page Véhicules (historique compris).
    assert.equal((await patch(f.truck.id, { teamId: teamOld.id, chauffeurId: driver.id }, "ADMIN", c, f.user.id)).status, 200)

    // Chantier fictif planifié avec l'AUTRE équipe homonyme.
    const client = await db.client.create({ data: { companyId: c, name: "Client fictif" } })
    const site = await db.worksite.create({ data: { companyId: c, clientId: client.id, name: "Chantier fictif", address: "1 rue de l'Exemple, 11170 Exemple", createdById: f.user.id } })
    for (const d of ["2030-03-04", "2030-03-05", "2030-03-06"])
      await db.assignment.create({ data: { worksiteId: site.id, teamId: teamPlanned.id, date: new Date(`${d}T00:00:00Z`) } })

    // Avant : « Aucun véhicule affecté à cette équipe » (cas du 18/11).
    let view = await worksiteView(c, site.id, "2030-03-01")
    assert.equal(view.length, 1)
    assert.equal(view[0].truck, null)

    // Proposition sur la fiche : le camion de l'homonyme en premier, signalé ; le libre ensuite.
    const fleet = (await db.truck.findMany({ where: { companyId: c, active: true, archivedAt: null }, select: { id: true, matricule: true, team: { select: { id: true, name: true } } } }))
      .map((t) => ({ id: t.id, matricule: t.matricule, label: "Véhicule", chauffeurName: null, team: t.team }))
    const proposed = assignableTrucksFor(view[0].teamName, fleet)
    assert.deepEqual(proposed.slice(0, 2).map((t) => [t.id, t.sameNameTeam]), [[f.truck.id, true], [other.id, false]])

    // Droits : un employé ne peut pas affecter ; l'équipe d'une autre société est refusée.
    assert.equal((await patch(f.truck.id, { teamId: teamPlanned.id }, "EMPLOYEE", c, driverUser.id)).status, 403)
    const foreignLeader = await db.employee.create({ data: { userId: f.user.id, companyId: f.otherCompany.id, role: "TEAM_LEADER", firstName: "X", lastName: "Y" } }).catch(async () => db.employee.findFirstOrThrow({ where: { companyId: f.otherCompany.id } }))
    const foreignTeam = await db.team.create({ data: { companyId: f.otherCompany.id, name: "Équipe Test", leaderId: foreignLeader.id } })
    assert.equal((await patch(f.truck.id, { teamId: foreignTeam.id }, "ADMIN", c, f.user.id)).status, 404)

    // « Affecter à l'équipe » (même appel que le bouton) : le camion change d'équipe, le chauffeur reste.
    const res = await patch(f.truck.id, { teamId: teamPlanned.id }, "ADMIN", c, f.user.id)
    assert.equal(res.status, 200)
    const truck = await db.truck.findUniqueOrThrow({ where: { id: f.truck.id } })
    assert.deepEqual([truck.teamId, truck.chauffeurId], [teamPlanned.id, driver.id])
    const history = await db.truckAssignment.findMany({ where: { truckId: f.truck.id }, orderBy: { startedAt: "asc" } })
    assert.equal(history.filter((h) => h.endedAt === null).length, 1, "une seule période ouverte")
    assert.equal(history.find((h) => h.endedAt === null)?.teamId, teamPlanned.id)
    assert.ok(history.some((h) => h.teamId === teamOld.id && h.endedAt !== null), "ancienne période fermée, conservée")

    // Après : véhicule et chauffeur visibles sur la fiche chantier.
    view = await worksiteView(c, site.id, "2030-03-01")
    assert.deepEqual([view[0].truck?.id, view[0].truck?.chauffeurName, view[0].tourStart, view[0].tourEnd], [f.truck.id, "Chauffeur Fictif", "2030-03-04", "2030-03-06"])

    // Puis la tournée (lien « Créer la tournée de ce véhicule ») passe les contrôles de planning.
    const tour = await createTour(f.truck.id, {
      title: "Chantier fictif", startsAt: "2030-03-04T07:00:00+01:00", endsAt: "2030-03-06T19:00:00+01:00", teamId: teamPlanned.id, chauffeurId: driver.id,
      stops: [{ label: "Chantier fictif", address: site.address!, worksiteId: site.id, clientId: client.id, addressValidated: true }],
    }, randomUUID(), f.deps())
    assert.equal(tour.replayed, false)
  } finally {
    process.env.PLANIFICATOR_VEHICLES_V3_ENABLED = prevV3
    await db.$disconnect()
  }
})
