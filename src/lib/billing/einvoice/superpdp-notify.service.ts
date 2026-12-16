/**
 * Lot PA9 — prévenir dans Planificator (cloche des notifications) ce que le passage du matin a fait ou n'a pas pu faire :
 * - des factures fournisseurs reçues par Super PDP attendent d'être validées ;
 * - l'autorisation Super PDP d'une société a expiré : plus rien ne passe tant qu'elle n'est pas reconnectée.
 * Destinataire : la personne qui a connecté le compte Super PDP (personne de référence du lot PA5).
 * Notifications internes seulement, jamais d'e-mail ; l'alerte de reconnexion n'est répétée qu'une fois par semaine.
 */
import type { PrismaClient } from "@prisma/client"
import { SUPERPDP_CONNECTOR } from "./superpdp-oauth"

export const IMPORTED_TITLE = "Factures reçues par Super PDP"
export const RECONNECT_TITLE = "Super PDP à reconnecter"
/** L'alerte de reconnexion n'est pas répétée avant autant de jours. */
export const RECONNECT_REMINDER_DAYS = 7

export function importedMessage(n: number): string {
  return n === 1 ? "1 facture fournisseur reçue par la plateforme est à valider." : `${n} factures fournisseurs reçues par la plateforme sont à valider.`
}

/** Nouvelles factures reçues : une notification pour la personne de référence. */
export async function notifyImported(db: PrismaClient, companyId: string, userId: string, imported: number): Promise<void> {
  if (imported <= 0) return
  await db.notification.create({ data: { userId, companyId, type: "AUTOMATION", title: IMPORTED_TITLE, message: importedMessage(imported), link: "/comptabilite/fournisseurs" } })
}

/** Connexions Super PDP en erreur (autorisation expirée ou retirée) des sociétés actives. */
export async function brokenConnections(db: PrismaClient): Promise<{ companyId: string; connectionId: string }[]> {
  const rows = await db.integrationConnection.findMany({
    where: { connectorType: SUPERPDP_CONNECTOR, status: "ERROR", company: { active: true } },
    orderBy: { createdAt: "asc" }, select: { id: true, companyId: true },
  })
  return rows.map((r) => ({ companyId: r.companyId, connectionId: r.id }))
}

/** Alerte de reconnexion, au plus une fois par semaine ; true si elle a été créée. */
export async function notifyReconnect(db: PrismaClient, companyId: string, userId: string, now: Date): Promise<boolean> {
  const since = new Date(now.getTime() - RECONNECT_REMINDER_DAYS * 86_400_000)
  const recent = await db.notification.findFirst({ where: { userId, companyId, title: RECONNECT_TITLE, createdAt: { gte: since } }, select: { id: true } })
  if (recent) return false
  await db.notification.create({ data: {
    userId, companyId, type: "AUTOMATION", title: RECONNECT_TITLE,
    message: "L'autorisation Super PDP a expiré : les factures reçues et les statuts ne passent plus. Reconnectez le compte dans Paramètres de facturation.",
    link: "/factures/parametres",
  } })
  return true
}
