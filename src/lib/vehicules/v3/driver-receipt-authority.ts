/**
 * Autorité « chauffeur » : le chauffeur attitré d'un camion (Truck.chauffeurId) peut y déposer un ticket
 * (justificatif EXPENSE_RECEIPT), le faire lire et enregistrer le plein correspondant. Rien d'autre :
 * ni lecture du dossier du camion, ni coûts, ni autre catégorie, ni autre camion.
 *
 * Accès « tous véhicules » : un employé coché « Ticket carburant / péage » (accès délégué posé dans la liste des
 * employés ou sur la fiche) et tout ADMIN / SUPER_ADMIN peuvent déposer un ticket sur n'importe quel camion ACTIF
 * de la société, avec exactement les mêmes limites (justificatif de dépense seulement).
 *
 * Tout est relu sous verrou à chaque transaction (utilisateur actif, entreprise active, profil employé
 * actif de l'entreprise, rôle de session identique au rôle effectif, camion actif dont il est le chauffeur).
 * L'autorité administrateur existante n'est pas modifiée.
 */
import type { Prisma } from "@prisma/client"
import { MileageDomainError } from "../mileage-domain"
import type { MileageActor } from "../mileage-access"
import { MODULE_TICKET_CARBURANT } from "@/lib/access/module-catalog"
import { readEmployeeModuleGrants } from "@/lib/access/module-grants"

export interface DriverSession { userId: string; companyId: string; role: string }

export const DRIVER_RECEIPT_ROLES = new Set(["EMPLOYEE", "TEAM_LEADER", "ADMIN", "SUPER_ADMIN"])
export const DRIVER_RECEIPT_CATEGORY = "EXPENSE_RECEIPT" as const

type Employee = { id: string; userId: string; companyId: string; active: boolean; role: string; firstName: string | null; lastName: string | null }

/** Session applicative → session chauffeur (aucune autre donnée n'est retenue). */
export function driverSessionFrom(raw: { user?: { id?: string | null; role?: string | null; companyId?: string | null } | null } | null): DriverSession {
  const u = raw?.user
  if (!u?.id || !u.companyId || !u.role) throw new MileageDomainError("UNAUTHENTICATED", 401)
  if (!DRIVER_RECEIPT_ROLES.has(u.role)) throw new MileageDomainError("FORBIDDEN", 403)
  return { userId: u.id, companyId: u.companyId, role: u.role }
}

/** Identité relue sous verrou ; renvoie le profil employé actif de l'entreprise. */
async function lockedDriverIdentity(tx: Prisma.TransactionClient, session: DriverSession) {
  const users = await tx.$queryRaw<MileageActor[]>`
    SELECT "id", "role"::text AS "role", "companyId", "active", "name" FROM "users" WHERE "id" = ${session.userId} FOR SHARE`
  const identity = users[0]
  if (!identity?.active) throw new MileageDomainError("UNAUTHENTICATED", 401)
  const companies = await tx.$queryRaw<{ active: boolean }[]>`SELECT "active" FROM "companies" WHERE "id" = ${session.companyId} FOR SHARE`
  if (!companies[0]?.active) throw new MileageDomainError("FORBIDDEN", 403)
  const employees = await tx.$queryRaw<Employee[]>`
    SELECT "id", "userId", "companyId", "active", "role"::text AS "role", "firstName", "lastName" FROM "employees"
    WHERE "userId" = ${identity.id} AND "companyId" = ${session.companyId} FOR SHARE`
  const employee = employees[0]
  // Un chauffeur est toujours un profil employé actif de l'entreprise (pas de repli « entreprise principale »).
  if (!employee?.active) throw new MileageDomainError("FORBIDDEN", 403)
  const effectiveRole = identity.role === "SUPER_ADMIN" ? "SUPER_ADMIN" : employee.role
  if (effectiveRole !== session.role || !DRIVER_RECEIPT_ROLES.has(effectiveRole)) throw new MileageDomainError("FORBIDDEN", 403)
  // Nom affiché (justificatif « ajouté par », notes) : nom du compte, sinon prénom et nom de la fiche employé,
  // jamais l'identifiant technique.
  const employeeName = [employee.firstName, employee.lastName].map((x) => x?.trim()).filter(Boolean).join(" ")
  const actor: MileageActor = { ...identity, name: identity.name?.trim() || employeeName || "Chauffeur", role: effectiveRole, companyId: session.companyId }
  const anyTruck = await hasAllTrucksAccess(tx, employee.id, session.companyId, effectiveRole)
  return { actor, employee, anyTruck }
}

/** Tous les camions actifs : ADMIN / SUPER_ADMIN d'office, sinon coche « Ticket carburant / péage » de la fiche. */
async function hasAllTrucksAccess(tx: Prisma.TransactionClient, employeeId: string, companyId: string, role: string): Promise<boolean> {
  if (role === "ADMIN" || role === "SUPER_ADMIN") return true
  return (await readEmployeeModuleGrants(tx, employeeId, companyId, role)).includes(MODULE_TICKET_CARBURANT)
}

const usableTruck = { active: true, archivedAt: null } as const

/**
 * Camions ouverts au ticket : ceux dont l'utilisateur est chauffeur attitré, ou tous les actifs (accès « tous véhicules »).
 * `suggested` : son camion (chauffeur attitré) ou celui de son équipe actuelle ; ils passent en tête et le seul suggéré
 * est présélectionné à l'écran. Simple aide à la saisie : l'autorisation ne dépend jamais de ce marqueur.
 */
export async function findDriverTrucks(tx: Prisma.TransactionClient, session: DriverSession) {
  const { employee, anyTruck } = await lockedDriverIdentity(tx, session)
  const trucks = await tx.truck.findMany({
    where: { companyId: session.companyId, ...usableTruck, ...(anyTruck ? {} : { chauffeurId: employee.id }) },
    select: { id: true, matricule: true, marque: true, modele: true, chauffeurId: true, teamId: true },
    orderBy: { matricule: "asc" },
  })
  const memberships = anyTruck
    ? await tx.teamMember.findMany({ where: { employeeId: employee.id, leftAt: null, team: { companyId: session.companyId } }, select: { teamId: true } })
    : []
  return rankDriverTrucks(trucks, employee.id, memberships.map((m) => m.teamId))
}

type RankableTruck = { id: string; matricule: string; marque: string | null; modele: string | null; chauffeurId: string | null; teamId: string | null }

/** Marque et ordonne (suggérés d'abord, ordre des matricules conservé) ; ne renvoie ni chauffeur ni équipe. */
export function rankDriverTrucks(trucks: readonly RankableTruck[], employeeId: string, teamIds: readonly string[]) {
  const teams = new Set(teamIds)
  const marked = trucks.map(({ chauffeurId, teamId, ...t }) => ({ ...t, suggested: chauffeurId === employeeId || (teamId !== null && teams.has(teamId)) }))
  return [...marked.filter((t) => t.suggested), ...marked.filter((t) => !t.suggested)]
}

/**
 * Autorise l'écriture d'un ticket sur `truckId`. Même forme de retour que l'autorité V3
 * ({ truck, actor, team, categories }) pour être injectée dans les services existants.
 */
export async function authorizeDriverReceipt(tx: Prisma.TransactionClient, truckId: string, session: DriverSession) {
  const locked = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "trucks" WHERE "id" = ${truckId} AND "companyId" = ${session.companyId} FOR UPDATE`
  if (!locked.length) throw new MileageDomainError("TRUCK_NOT_FOUND", 404)
  const truck = await tx.truck.findFirst({ where: { id: truckId, companyId: session.companyId } })
  if (!truck) throw new MileageDomainError("TRUCK_NOT_FOUND", 404)
  const { actor, employee, anyTruck } = await lockedDriverIdentity(tx, session)
  // Ni chauffeur de ce camion ni accès « tous véhicules » sur un camion actif : même réponse qu'un camion inexistant.
  const allowed = truck.chauffeurId === employee.id || (anyTruck && truck.active === true && truck.archivedAt === null)
  if (!allowed) throw new MileageDomainError("TRUCK_NOT_FOUND", 404)
  return { truck, actor, team: null, categories: [DRIVER_RECEIPT_CATEGORY] as const }
}
