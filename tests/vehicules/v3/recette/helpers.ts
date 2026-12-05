/**
 * Outils communs de la recette locale « ticket carburant ↔ relevé bancaire ».
 * Base PostgreSQL locale JETABLE uniquement (refus de tout autre hôte) ; stockage des pièces en mémoire ;
 * aucune donnée réelle, aucun service externe, aucun drapeau de déploiement modifié (variables du processus de test).
 */
import { randomUUID } from "node:crypto"
import { readFileSync } from "node:fs"
import path from "node:path"
import { PrismaClient } from "@prisma/client"
import { fixture } from "../../pg/fixtures"
import { buildDocumentStorageKey, type DocumentStoragePort } from "../../../../src/lib/vehicules/v3/document-storage.port"

export function recetteDb() {
  const value = process.env.RECETTE_DATABASE_URL
  if (!value) throw new Error("RECETTE_DATABASE_URL requis : base PostgreSQL locale jetable, migrée (voir docs/recette-ticket-carburant-banque.md)")
  const url = new URL(value)
  if (!["127.0.0.1", "localhost"].includes(url.hostname) || !/test/.test(url.pathname)) throw new Error("Base locale de test uniquement")
  return new PrismaClient({ datasources: { db: { url: value } } })
}

export function memoryStorage() {
  const blobs = new Map<string, Uint8Array>()
  const storage: DocumentStoragePort = {
    provider: "cloudinary",
    async store(location, bytes) { const storageKey = buildDocumentStorageKey(location); blobs.set(storageKey, Uint8Array.from(bytes)); return { storageKey, created: true } },
    async destroy(key) { blobs.delete(key) },
    async createSignedUrl(key) { return `https://storage.example.test/${encodeURIComponent(key)}` },
  }
  return { storage, blobs }
}

export const TICKETS_DIR = path.join(__dirname, "tickets")
export const ticketFile = (id: string) => ({ filename: `${id}.jpg`, declaredMimeType: "image/jpeg", bytes: new Uint8Array(readFileSync(path.join(TICKETS_DIR, `${id}.jpg`))) })
export const expectedTickets = (): Record<string, { fuel: boolean; amount: string | null; litres: string | null; day: string; mileage: number | null; refund: boolean }> =>
  JSON.parse(readFileSync(path.join(TICKETS_DIR, "expected.json"), "utf8"))

/** Entreprise fictive : administrateur, camion, chauffeur attitré (EMPLOYEE). */
export async function recetteCompany(db: PrismaClient, storage: DocumentStoragePort) {
  const f = await fixture(db)
  const user = await db.user.create({ data: { email: `${randomUUID()}@example.test`, password: "unused", role: "EMPLOYEE", companyId: f.company.id, name: "Chauffeur Fictif" } })
  const employee = await db.employee.create({ data: { userId: user.id, companyId: f.company.id, role: "EMPLOYEE", firstName: "Chauffeur", lastName: "Fictif" } })
  await db.truck.update({ where: { id: f.truck.id }, data: { chauffeurId: employee.id } })
  // Environnement minimal : aucun drapeau de lecture ni de comptabilité, sauf ceux passés explicitement.
  const driverDeps = (env: NodeJS.ProcessEnv = { NODE_ENV: "test" }) => ({
    auth: async () => ({ user: { id: user.id, role: "EMPLOYEE", companyId: f.company.id } }), db, storage, env,
  })
  return { ...f, driver: { user, employee }, driverDeps }
}
