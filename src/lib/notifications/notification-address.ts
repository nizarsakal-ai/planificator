/**
 * Adresse e-mail choisie par la société pour ses e-mails d'administration (Paramètres, 24/12/2026).
 * Renseignée : UN seul e-mail part à cette adresse, au lieu d'un par compte administrateur. Vide, ou illisible en base :
 * les adresses des comptes, comme avant. Les e-mails personnels (mot de passe, invitation, documents du salarié,
 * signature) ne passent jamais par ici.
 */
import type { PrismaClient } from "@prisma/client"

export type AddressDb = Pick<PrismaClient, "companySettings">

export async function companyNotificationAddress(db: AddressDb, companyId: string): Promise<string | null> {
  try {
    const row = await db.companySettings.findUnique({ where: { companyId }, select: { notificationEmail: true } })
    return row?.notificationEmail?.trim() || null
  } catch {
    return null
  }
}

/** Destinataires d'un e-mail d'administration, sans doublon ni adresse fictive (.invalid). */
export async function administrationRecipients(db: AddressDb, companyId: string, accountEmails: readonly (string | null | undefined)[]): Promise<string[]> {
  const chosen = await companyNotificationAddress(db, companyId)
  const list = chosen ? [chosen] : accountEmails
  return [...new Set(list.map((e) => (e ?? "").trim().toLowerCase()).filter((e) => e && !e.endsWith(".invalid")))]
}
