/**
 * Lot PA9 — prévenir dans Planificator (cloche des notifications) ce que le passage du matin a fait ou n'a pas pu faire :
 * - des factures fournisseurs reçues par Super PDP attendent d'être validées ;
 * - l'autorisation Super PDP d'une société a expiré : plus rien ne passe tant qu'elle n'est pas reconnectée.
 * Destinataires (lot PA11) : la personne qui a connecté le compte Super PDP (personne de référence du lot PA5) et tous
 * les administrateurs actifs de la société (compte rattaché à la société, ou fiche administrateur dans la société).
 * Lot PA12 : les factures reçues sont aussi signalées aux personnes qui ont l'accès délégué « Comptabilité » ou
 * « Factures fournisseurs » (fiche salarié ou chef d'équipe active). L'alerte de reconnexion reste aux administrateurs,
 * seuls à pouvoir reconnecter le compte.
 * Notifications internes seulement, jamais d'e-mail ; l'alerte de reconnexion n'est répétée qu'une fois par semaine.
 */
import type { PrismaClient, Role } from "@prisma/client"
import { GRANTABLE_ROLES, MODULE_COMPTABILITE, MODULE_FACTURES_FOURNISSEURS, grantableKeysForRole } from "@/lib/access/module-catalog"
import { SUPERPDP_CONNECTOR } from "./superpdp-oauth"

export const IMPORTED_TITLE = "Factures reçues par Super PDP"
export const RECONNECT_TITLE = "Super PDP à reconnecter"
/** L'alerte de reconnexion n'est pas répétée avant autant de jours. */
export const RECONNECT_REMINDER_DAYS = 7

export function importedMessage(n: number): string {
  return n === 1 ? "1 facture fournisseur reçue par la plateforme est à valider." : `${n} factures fournisseurs reçues par la plateforme sont à valider.`
}

/** Lot PA11 — personne de référence (si elle a encore accès) puis administrateurs actifs de la société, sans doublon. */
export async function alertRecipients(db: PrismaClient, companyId: string, referenceUserId: string | null): Promise<string[]> {
  const admins = await db.user.findMany({
    where: { companyId, active: true, role: { in: ["ADMIN", "SUPER_ADMIN"] }, company: { active: true } },
    orderBy: { createdAt: "asc" }, select: { id: true },
  })
  const profiles = await db.employee.findMany({
    where: { companyId, active: true, role: "ADMIN", user: { active: true }, company: { active: true } },
    orderBy: { createdAt: "asc" }, select: { userId: true },
  })
  return [...new Set([...(referenceUserId ? [referenceUserId] : []), ...admins.map((a) => a.id), ...profiles.map((p) => p.userId)])]
}

/** Lot PA12 — personnes ayant la coche « Comptabilité » ou « Factures fournisseurs » (fiche active, compte actif). Erreur ⇒ personne. */
export async function delegatedInvoiceRecipients(db: PrismaClient, companyId: string): Promise<string[]> {
  try {
    const rows = await db.employeeModuleGrant.findMany({
      where: {
        companyId, moduleKey: { in: [MODULE_COMPTABILITE, MODULE_FACTURES_FOURNISSEURS] },
        employee: { active: true, role: { in: GRANTABLE_ROLES as Role[] }, user: { active: true }, company: { active: true } },
      },
      orderBy: { createdAt: "asc" }, select: { moduleKey: true, employee: { select: { userId: true, role: true } } },
    })
    return [...new Set(rows.filter((r) => grantableKeysForRole(r.employee.role).includes(r.moduleKey)).map((r) => r.employee.userId))]
  } catch {
    return []
  }
}

/** Destinataires de l'alerte « factures reçues » : personne de référence, administrateurs, puis accès délégués, sans doublon. */
export async function importedRecipients(db: PrismaClient, companyId: string, referenceUserId: string | null): Promise<string[]> {
  return [...new Set([...(await alertRecipients(db, companyId, referenceUserId)), ...(await delegatedInvoiceRecipients(db, companyId))])]
}

/** Nouvelles factures reçues : une notification par destinataire ; renvoie le nombre créé. */
export async function notifyImported(db: PrismaClient, companyId: string, userIds: string[], imported: number): Promise<number> {
  if (imported <= 0) return 0
  for (const userId of userIds) {
    await db.notification.create({ data: { userId, companyId, type: "AUTOMATION", title: IMPORTED_TITLE, message: importedMessage(imported), link: "/comptabilite/fournisseurs" } })
  }
  return userIds.length
}

/** Connexions Super PDP en erreur (autorisation expirée ou retirée) des sociétés actives. */
export async function brokenConnections(db: PrismaClient): Promise<{ companyId: string; connectionId: string }[]> {
  const rows = await db.integrationConnection.findMany({
    where: { connectorType: SUPERPDP_CONNECTOR, status: "ERROR", company: { active: true } },
    orderBy: { createdAt: "asc" }, select: { id: true, companyId: true },
  })
  return rows.map((r) => ({ companyId: r.companyId, connectionId: r.id }))
}

/** Alerte de reconnexion, au plus une fois par semaine pour chaque destinataire ; renvoie le nombre créé. */
export async function notifyReconnect(db: PrismaClient, companyId: string, userIds: string[], now: Date): Promise<number> {
  const since = new Date(now.getTime() - RECONNECT_REMINDER_DAYS * 86_400_000)
  let created = 0
  for (const userId of userIds) {
    const recent = await db.notification.findFirst({ where: { userId, companyId, title: RECONNECT_TITLE, createdAt: { gte: since } }, select: { id: true } })
    if (recent) continue
    await db.notification.create({ data: {
      userId, companyId, type: "AUTOMATION", title: RECONNECT_TITLE,
      message: "L'autorisation Super PDP a expiré : les factures reçues et les statuts ne passent plus. Reconnectez le compte dans Paramètres de facturation.",
      link: "/factures/parametres",
    } })
    created++
  }
  return created
}
