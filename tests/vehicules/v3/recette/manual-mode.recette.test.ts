/**
 * Recette R4 — mode manuel : lecture automatique désactivée ou indisponible. Le chauffeur saisit montant, litres,
 * date ; l'enregistrement (justificatif + plein « à valider ») fonctionne à l'identique. PostgreSQL jetable.
 */
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { after, test } from "node:test"
import { readMyTrucks, recognizeDriverTicket, submitDriverTicket } from "../../../../src/lib/vehicules/v3/driver-fuel-ticket-service"
import { memoryStorage, recetteCompany, recetteDb, ticketFile } from "./helpers"

const db = recetteDb()
after(() => db.$disconnect())
process.env.PLANIFICATOR_VEHICLES_V3_ENABLED = "true"
const OFF = { ...process.env, PLANIFICATOR_VEHICLE_DOCUMENT_RECOGNITION_ENABLED: "false" }
const ON_WITHOUT_ENGINE = { ...process.env, PLANIFICATOR_VEHICLE_DOCUMENT_RECOGNITION_ENABLED: "true", VEHICLE_OCR_WORKER_PATH: "/nonexistent/recette/worker.cjs" }

test("R4 — mode manuel : lecture désactivée ou moteur absent, saisie manuelle enregistrée", { timeout: 60_000 }, async () => {
  const { storage, blobs } = memoryStorage()
  const c = await recetteCompany(db, storage)

  // L'écran sait d'avance qu'il n'y a pas de lecture : il n'en demande pas.
  assert.equal((await readMyTrucks(c.driverDeps(OFF))).recognitionEnabled, false)
  assert.equal((await readMyTrucks(c.driverDeps({ ...OFF, PLANIFICATOR_VEHICLE_DOCUMENT_RECOGNITION_ENABLED: "true" }))).recognitionEnabled, true)

  // Appel direct malgré tout : refus propre, aucun fichier écrit.
  await assert.rejects(recognizeDriverTicket(c.truck.id, ticketFile("t1-gazole-net"), c.driverDeps(OFF)), /RECOGNITION_DISABLED/)
  await assert.rejects(recognizeDriverTicket(c.truck.id, ticketFile("t1-gazole-net"), c.driverDeps(ON_WITHOUT_ENGINE)), /RECOGNITION_UNAVAILABLE/)
  assert.equal(blobs.size, 0)

  // Saisie manuelle (virgules françaises, compteur facultatif) : justificatif + plein « à valider ».
  const r = await submitDriverTicket({ truckId: c.truck.id, kind: "FUEL", amount: "95,50", litres: "52,3", day: "2026-11-05", station: "STATION RELAIS DU MIDI", mileage: "123456" },
    ticketFile("t1-gazole-net"), randomUUID(), c.driverDeps(OFF))
  assert.equal(r.outcome, "CREATED")
  const e = await db.vehicleExpense.findUniqueOrThrow({ where: { id: r.expenseId } })
  assert.deepEqual([e.category, e.status, e.amount.toFixed(2), e.litres?.toString(), !!e.documentVersionId], ["FUEL", "PENDING", "95.50", "52.3", true])
  assert.equal(blobs.size, 1)

  // Ticket du jour, envoyé quelle que soit l'heure : jamais refusé comme « dépense future » (correctif #156).
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date())
  const r2 = await submitDriverTicket({ truckId: c.truck.id, amount: "61,20", day: today }, ticketFile("t3-sp95-e10"), randomUUID(), c.driverDeps(OFF))
  assert.equal(r2.outcome, "CREATED")

  // Saisie invalide : refus, rien de stocké (litres sans format, montant nul, date future).
  const before = blobs.size
  for (const bad of [{ amount: "95,50", litres: "beaucoup" }, { amount: "0" }, { amount: "-5" }]) {
    await assert.rejects(submitDriverTicket({ truckId: c.truck.id, day: "2026-11-05", ...bad }, ticketFile("t4-non-carburant"), randomUUID(), c.driverDeps(OFF)), /INVALID_PAYLOAD/)
  }
  await assert.rejects(submitDriverTicket({ truckId: c.truck.id, amount: "10", day: "2099-01-01" }, ticketFile("t4-non-carburant"), randomUUID(), c.driverDeps(OFF)), /TICKET_DATE_INVALID/)
  assert.equal(blobs.size, before)
})
