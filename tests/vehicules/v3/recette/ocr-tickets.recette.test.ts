/**
 * Recette R1 — lecture RÉELLE des tickets fictifs par le moteur local isolé (Tesseract, processus enfant),
 * via le parcours chauffeur (autorité chauffeur + lecture), sans aucune écriture.
 * Prérequis : `node scripts/build-vehicle-ocr-worker.mjs` (produit .vehicle-ocr-worker/worker.cjs).
 */
import assert from "node:assert/strict"
import { writeFileSync } from "node:fs"
import path from "node:path"
import { after, test } from "node:test"
import { recognizeDriverTicket } from "../../../../src/lib/vehicules/v3/driver-fuel-ticket-service"
import { expectedTickets, memoryStorage, recetteCompany, recetteDb, ticketFile } from "./helpers"

const db = recetteDb()
after(() => db.$disconnect())
process.env.PLANIFICATOR_VEHICLES_V3_ENABLED = "true"
// Drapeau de lecture activé pour CE processus de test seulement (aucun réglage de déploiement touché).
const env = { ...process.env, PLANIFICATOR_VEHICLE_DOCUMENT_RECOGNITION_ENABLED: "true" }

test("R1 — lecture réelle des 5 tickets fictifs", { timeout: 300_000 }, async () => {
  const { storage, blobs } = memoryStorage()
  const c = await recetteCompany(db, storage)
  const results: Record<string, unknown> = {}
  for (const [id, exp] of Object.entries(expectedTickets())) {
    const t0 = Date.now()
    const r = await recognizeDriverTicket(c.truck.id, ticketFile(id), c.driverDeps(env))
    const got = {
      readable: r.readable, fuel: r.fuel, refund: r.refund,
      amount: r.amount?.value ?? null, litres: r.litres?.value ?? null, day: r.day?.value ?? null,
      mileage: r.mileage?.value ?? null, station: r.station?.value ?? null,
      sure: { amount: r.amount?.sure ?? null, litres: r.litres?.sure ?? null, day: r.day?.sure ?? null },
      ms: Date.now() - t0,
    }
    const norm = (v: string | null) => (v === null ? null : Number(v.replace(",", ".")).toFixed(2))
    results[id] = {
      expected: exp, got,
      ok: {
        readable: got.readable,
        fuel: got.fuel === exp.fuel,
        refund: got.refund === exp.refund,
        amount: norm(got.amount) === norm(exp.amount),
        litres: norm(got.litres) === norm(exp.litres),
        day: got.day === exp.day,
        mileage: exp.mileage === null || got.mileage === exp.mileage,
      },
    }
  }
  // Rapport écrit pour la fiche de recette (aucune donnée réelle).
  const out = process.env.RECETTE_REPORT_DIR
  if (out) writeFileSync(path.join(out, "r1-ocr.json"), JSON.stringify(results, null, 2))
  console.log(JSON.stringify(results, null, 2))
  assert.equal(blobs.size, 0, "la lecture n'écrit rien")
  // Critère de recette : AUCUNE valeur proposée fausse (une valeur absente se saisit à la main).
  const norm = (v: string | null) => (v === null ? null : Number(v.replace(",", ".")).toFixed(2))
  for (const [id, raw] of Object.entries(results)) {
    const { expected: e, got: g } = raw as { expected: ReturnType<typeof expectedTickets>[string]; got: { readable: boolean; fuel: boolean; refund: boolean; amount: string | null; litres: string | null; day: string | null; mileage: number | null } }
    assert.equal(g.readable, true, `${id} : lisible`)
    assert.equal(g.fuel, e.fuel, `${id} : carburant`)
    assert.equal(g.refund, e.refund, `${id} : remboursement`)
    if (g.amount !== null) assert.equal(norm(g.amount), norm(e.amount), `${id} : montant proposé faux`)
    if (g.litres !== null) assert.equal(norm(g.litres), norm(e.litres), `${id} : litres proposés faux`)
    if (g.day !== null) assert.equal(g.day, e.day, `${id} : date proposée fausse`)
    if (g.mileage !== null) assert.equal(g.mileage, e.mileage, `${id} : kilométrage proposé faux`)
  }
  const r5 = results["t5-remboursement"] as { got: { amount: string | null; litres: string | null } }
  assert.deepEqual([r5.got.amount, r5.got.litres], [null, null], "remboursement : ni montant ni litres proposés")
})
