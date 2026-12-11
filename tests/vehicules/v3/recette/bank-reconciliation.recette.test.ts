/**
 * Recette R2/R3 — rapprochement des tickets carburant avec un relevé bancaire CSV FICTIF, sur PostgreSQL jetable.
 *
 * Parcours réel, sans simulation des services métier : import du relevé (Comptabilité → Banque, même fonction que
 * l'écran), enregistrement automatique des pleins des cartes reconnues, tickets des chauffeurs avant et après le
 * relevé, confirmation manuelle d'une ligne douteuse, coûts par chantier, facture fournisseur issue du ticket.
 * Deux camions partent le même jour (cas réel décrit par l'exploitation). Péages hors périmètre (suivis ailleurs).
 *
 * Critère : chaque plein du relevé existe UNE seule fois côté véhicule, quel que soit l'ordre ticket / relevé,
 * y compris après réimport, rejeu réseau et double clic.
 */
import assert from "node:assert/strict"
import { createHash, randomUUID } from "node:crypto"
import { writeFileSync } from "node:fs"
import path from "node:path"
import { after, test } from "node:test"
import { importBankStatement } from "../../../../src/lib/accounting/c5/bank.service"
import { guessBankMapping } from "../../../../src/lib/accounting/c5/bank-import"
import { autoRecordBankFuel, readBankFuel } from "../../../../src/lib/vehicules/v3/bank-fuel-service"
import { bankFuelExpenseCommand, bankLineIdempotencyKey } from "../../../../src/lib/vehicules/v3/bank-fuel-domain"
import { executeExpenseCommand } from "../../../../src/lib/vehicules/v3/expense-service"
import { submitDriverTicket } from "../../../../src/lib/vehicules/v3/driver-fuel-ticket-service"
import { readWorksiteCosts } from "../../../../src/lib/vehicules/v3/worksite-costs-service"
import { memoryStorage, recetteCompany, recetteDb, ticketFile } from "./helpers"

const db = recetteDb()
after(() => db.$disconnect())
process.env.PLANIFICATOR_VEHICLES_V3_ENABLED = "true"

// Relevé fictif de novembre : cartes X1111 (camion A) et X2222 (camion B) ; X3333 jamais vue ; virements ; crédit client.
const CSV_NOV = [
  "Date;Libellé;Montant;Référence",
  "05/11/2026;CARTE X1111 05/11 STATION RELAIS DU MIDI CARCASSONNE;-95,50;",
  "06/11/2026;CARTE X2222 06/11 AIRE DES CORBIERES LEZIGNAN;-78,40;",
  "09/11/2026;CARTE X1111 09/11 STATION RELAIS DU MIDI CARCASSONNE;-88,00;",
  "10/11/2026;CARTE X2222 10/11 ESSO EXPRESS SAVERDUN;-61,20;",
  "11/11/2026;CARTE X3333 11/11 TOTAL NARBONNE;-50,00;",
  "12/11/2026;VIR SEPA TOTAL REGLEMENT FACTURE 2026-118;-500,00;",
  "13/11/2026;VIR SEPA CLIENT MAIRIE FICTIVE;1200,00;",
].join("\n")
// Relevé chevauchant (exporté plus tard, du 09 au 20/11) : la ligne du 09/11 y figure de nouveau.
const CSV_OVERLAP = [
  "Date;Libellé;Montant;Référence",
  "09/11/2026;CARTE X1111 09/11 STATION RELAIS DU MIDI CARCASSONNE;-88,00;",
  "18/11/2026;CARTE X1111 18/11 STATION DES TROIS PONTS SAVERDUN;-54,90;",
].join("\n")

const mapping = (csv: string) => guessBankMapping(csv.split("\n")[0].split(";"))
const day = (d: string) => new Date(`${d}T00:00:00.000Z`)

test("R2/R3 — relevé CSV fictif × tickets chauffeurs : rapprochement, aucun doublon", { timeout: 120_000 }, async () => {
  const { storage, blobs } = memoryStorage()
  const c = await recetteCompany(db, storage)
  const report: Record<string, unknown> = {}
  const admin = { auth: async () => c.session(), db }
  const execute = (truckId: string, body: unknown, key: string, deps: { auth: () => Promise<unknown>; db: typeof db }) =>
    executeExpenseCommand(truckId, body, key, deps as Parameters<typeof executeExpenseCommand>[3])

  // Second camion et second chauffeur : deux départs le même jour.
  const truckA = c.truck
  const userB = await db.user.create({ data: { email: `${randomUUID()}@example.test`, password: "unused", role: "EMPLOYEE", companyId: c.company.id, name: "Chauffeur B" } })
  const empB = await db.employee.create({ data: { userId: userB.id, companyId: c.company.id, role: "EMPLOYEE", firstName: "Chauffeur", lastName: "B" } })
  const truckB = await db.truck.create({ data: { companyId: c.company.id, matricule: `B-${randomUUID().slice(0, 6)}`, chauffeurId: empB.id } })
  const driverB = { auth: async () => ({ user: { id: userB.id, role: "EMPLOYEE", companyId: c.company.id } }), db, storage, env: { NODE_ENV: "test" } as NodeJS.ProcessEnv }

  // Chantiers fictifs et tournées du 02 au 14/11 (même jour de départ).
  const client = await db.client.create({ data: { name: "Client fictif", companyId: c.company.id } })
  const wsA = await db.worksite.create({ data: { name: "Chantier fictif Carcassonne", clientId: client.id, companyId: c.company.id, createdById: c.user.id, address: "1 place Fictive, 11000 Carcassonne" } })
  const wsB = await db.worksite.create({ data: { name: "Chantier fictif Saverdun", clientId: client.id, companyId: c.company.id, createdById: c.user.id, address: "2 rue Fictive, 09700 Saverdun" } })
  for (const [truck, ws] of [[truckA, wsA], [truckB, wsB]] as const) {
    await db.vehicleTour.create({ data: {
      companyId: c.company.id, truckId: truck.id, title: `Tournée ${ws.name}`, startsAt: new Date("2026-11-02T06:00:00Z"), endsAt: new Date("2026-11-14T18:00:00Z"),
      status: "PLANNED", createdById: c.user.id, estimatedKm: 1500,
      stops: { create: [{ position: 0, label: ws.name, address: ws.address!, worksiteId: ws.id, validatedById: c.user.id }] },
    } })
  }

  // ── Étape 1 : tickets à la pompe AVANT le relevé (saisie manuelle des valeurs : mode sans lecture automatique).
  const kA1 = randomUUID()
  const tA1 = await submitDriverTicket({ truckId: truckA.id, amount: "95,50", litres: "52,30", day: "2026-11-05", station: "STATION RELAIS DU MIDI" }, ticketFile("t1-gazole-net"), kA1, c.driverDeps())
  const tB1 = await submitDriverTicket({ truckId: truckB.id, amount: "78,40", litres: "42,85", day: "2026-11-06", station: "AIRE DES CORBIERES" }, ticketFile("t2-gazole-photo-de-travers"), randomUUID(), driverB)
  assert.deepEqual([tA1.outcome, tB1.outcome], ["CREATED", "CREATED"])
  // Rejeu réseau du même envoi (même clé) : rien de nouveau.
  const tA1bis = await submitDriverTicket({ truckId: truckA.id, amount: "95,50", litres: "52,30", day: "2026-11-05", station: "STATION RELAIS DU MIDI" }, ticketFile("t1-gazole-net"), kA1, c.driverDeps())
  assert.equal(tA1bis.replayed, true)

  // ── Étape 2 : import du relevé de novembre, puis enregistrement automatique (comme l'écran Comptabilité → Banque).
  const imp = await importBankStatement(db, { companyId: c.company.id, userId: c.user.id }, CSV_NOV, "releve-novembre-fictif.csv", mapping(CSV_NOV))
  assert.equal(imp.ok, true, JSON.stringify(imp))
  const auto1 = await autoRecordBankFuel({ ...admin, execute }, new Date("2026-11-24T10:00:00Z"))
  report.import1 = imp.ok ? imp.value : imp
  report.auto1 = auto1

  const fuel = async (truckId: string) => db.vehicleExpense.findMany({ where: { companyId: c.company.id, truckId, category: "FUEL", status: { in: ["PENDING", "APPROVED"] } }, orderBy: { occurredAt: "asc" } })
  const summary = async (truckId: string) => (await fuel(truckId)).map((e) => `${e.occurredAt.toISOString().slice(0, 10)} ${e.amount.toFixed(2)} ${e.reference?.startsWith("BANQUE:") ? "relevé" : "ticket"}${e.documentVersionId ? "+justif" : ""}`)

  // Cartes apprises grâce aux tickets : X1111 → A, X2222 → B. Pleins sans ticket créés seuls, sur le bon camion.
  assert.deepEqual(await summary(truckA.id), ["2026-11-05 95.50 ticket+justif", "2026-11-09 88.00 relevé"])
  assert.deepEqual(await summary(truckB.id), ["2026-11-06 78.40 ticket+justif", "2026-11-10 61.20 relevé"])
  assert.equal(auto1.created, 2)

  // Ligne douteuse (carte X3333 inconnue, deux camions en route, ville hors tournée) : proposée aux deux camions, jamais créée seule.
  const pendA = await readBankFuel(truckA.id, { from: "2026-11-01", to: "2026-11-30" }, admin)
  const pendB = await readBankFuel(truckB.id, { from: "2026-11-01", to: "2026-11-30" }, admin)
  assert.deepEqual(pendA.forTruck.map((l) => l.label), [])
  assert.deepEqual(pendA.toConfirm.map((l) => l.label), ["CARTE X3333 11/11 TOTAL NARBONNE"])
  assert.deepEqual(pendB.toConfirm.map((l) => l.label), ["CARTE X3333 11/11 TOTAL NARBONNE"])
  assert.equal(pendA.recordedCount, 2)
  report.pending = { A: pendA.toConfirm.map((l) => l.resolution), B: pendB.toConfirm.map((l) => l.resolution) }

  // ── Étape 3 : ticket photographié APRÈS le relevé (plein du 09/11) : complète le plein du relevé, ne le double pas.
  const tA2 = await submitDriverTicket({ truckId: truckA.id, amount: "88,00", litres: "48,10", day: "2026-11-09", station: "STATION RELAIS DU MIDI" }, ticketFile("t3-sp95-e10"), randomUUID(), c.driverDeps())
  assert.equal(tA2.outcome, "COMPLETED_BANK_EXPENSE")
  assert.deepEqual(await summary(truckA.id), ["2026-11-05 95.50 ticket+justif", "2026-11-09 88.00 relevé+justif"])
  const completed = (await fuel(truckA.id))[1]
  assert.equal(completed.litres?.toString(), "48.1")

  // ── Étape 4 : confirmation manuelle de la ligne douteuse pour A (« C'est ce camion »), double clic compris.
  const line = pendA.toConfirm[0]
  for (let i = 0; i < 2; i++) await executeExpenseCommand(truckA.id, bankFuelExpenseCommand(line), line.idempotencyKey, admin)
  assert.equal((await fuel(truckA.id)).length, 3)
  assert.deepEqual((await readBankFuel(truckB.id, { from: "2026-11-01", to: "2026-11-30" }, admin)).toConfirm, [], "plus proposée au camion B")

  // ── Étape 5 : réimport du même fichier, relevé chevauchant, nouvel enregistrement automatique : aucun doublon.
  const again = await importBankStatement(db, { companyId: c.company.id, userId: c.user.id }, CSV_NOV, "releve-novembre-fictif.csv", mapping(CSV_NOV))
  assert.equal(again.ok, false, "même fichier refusé")
  const overlap = await importBankStatement(db, { companyId: c.company.id, userId: c.user.id }, CSV_OVERLAP, "releve-chevauchant-fictif.csv", mapping(CSV_OVERLAP))
  assert.equal(overlap.ok, true, JSON.stringify(overlap))
  report.overlap = overlap.ok ? overlap.value : overlap
  const auto2 = await autoRecordBankFuel({ ...admin, execute }, new Date("2026-11-24T10:00:00Z"))
  report.auto2 = auto2
  // Seul le nouveau plein du 18/11 (carte X1111 reconnue) est ajouté ; la ligne du 09/11 du relevé chevauchant
  // reste une collision à résoudre en comptabilité, jamais un second plein.
  assert.deepEqual(await summary(truckA.id), ["2026-11-05 95.50 ticket+justif", "2026-11-09 88.00 relevé+justif", "2026-11-11 50.00 relevé", "2026-11-18 54.90 relevé"])
  assert.deepEqual(await summary(truckB.id), ["2026-11-06 78.40 ticket+justif", "2026-11-10 61.20 relevé"])
  const auto3 = await autoRecordBankFuel({ ...admin, execute }, new Date("2026-11-24T10:00:00Z"))
  assert.equal((await fuel(truckA.id)).length + (await fuel(truckB.id)).length, 6, "relance de l'enregistrement automatique : rien de nouveau")
  report.auto3 = auto3

  // ── Étape 6 : coûts par chantier : chaque plein compté une fois, sur le chantier de la tournée.
  const costsA = await readWorksiteCosts(truckA.id, { from: "2026-11-01", to: "2026-11-30" }, admin)
  const costsB = await readWorksiteCosts(truckB.id, { from: "2026-11-01", to: "2026-11-30" }, admin)
  const fuelOf = (r: typeof costsA, wsId: string) => r.rows.find((x) => x.worksiteId === wsId)?.expenses.FUEL
  assert.equal(fuelOf(costsA, wsA.id), 233.5)
  assert.equal(costsA.rows.find((x) => x.worksiteId === null)?.expenses.FUEL, 54.9, "18/11 : hors tournée")
  assert.equal(fuelOf(costsB, wsB.id), 139.6)
  report.costs = { A: costsA.rows.map((r) => [r.name, r.expenses.FUEL]), B: costsB.rows.map((r) => [r.name, r.expenses.FUEL]) }

  // Justificatifs : un par ticket envoyé (3), aucun pour les pleins venus du seul relevé.
  assert.equal(blobs.size, 3)
  assert.equal(await db.bankTransaction.count({ where: { companyId: c.company.id } }), 9)

  const out = process.env.RECETTE_REPORT_DIR
  if (out) writeFileSync(path.join(out, "r2-banque.json"), JSON.stringify(report, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2))
  void createHash; void day
})

test("R2 — facture fournisseur issue du ticket : une seule, même si le ticket est renvoyé ou scanné à la main", { timeout: 60_000 }, async () => {
  const { storage } = memoryStorage()
  const c = await recetteCompany(db, storage)
  const tasks: Array<() => Promise<void>> = []
  const deps = { ...c.driverDeps({ ...process.env, ACCOUNTING_MODULE_ENABLED: "true" }), afterResponse: (t: () => Promise<void>) => { tasks.push(t) } }
  const run = async () => { while (tasks.length) await tasks.shift()!() }
  const invoices = () => db.supplierInvoice.findMany({ where: { companyId: c.company.id }, select: { supplierName: true, totalTTCCents: true, status: true, category: true } })

  const key = randomUUID()
  await submitDriverTicket({ truckId: c.truck.id, amount: "95,50", litres: "52,30", day: "2026-11-05", station: "STATION RELAIS DU MIDI" }, ticketFile("t1-gazole-net"), key, deps)
  await run()
  // Rejeu (même clé) : aucune tâche, aucune facture de plus.
  await submitDriverTicket({ truckId: c.truck.id, amount: "95,50", litres: "52,30", day: "2026-11-05", station: "STATION RELAIS DU MIDI" }, ticketFile("t1-gazole-net"), key, deps)
  await run()
  // Même plein renvoyé par erreur avec une nouvelle photo et une nouvelle clé : le doublon comptable est détecté.
  await submitDriverTicket({ truckId: c.truck.id, amount: "95,50", litres: "52,30", day: "2026-11-05", station: "STATION RELAIS DU MIDI" }, ticketFile("t2-gazole-photo-de-travers"), randomUUID(), deps)
  await run()
  const list = await invoices()
  assert.equal(list.length, 1, JSON.stringify(list, (_k, v) => (typeof v === "bigint" ? v.toString() : v)))
  assert.deepEqual([list[0].status, list[0].totalTTCCents.toString(), list[0].category], ["PENDING", "9550", "deplacement"])
})
