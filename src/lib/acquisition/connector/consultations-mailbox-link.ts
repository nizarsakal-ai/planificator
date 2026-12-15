/**
 * Boîte Gmail Consultations ajoutée à une société qui en a déjà une.
 *
 * 1. Lien d'intégration : l'admission des consultations exige UNE connexion d'intégration par boîte
 *    (`config.gmailMailboxId` + `sourcePartners`). Sans elle, chaque message de la nouvelle boîte échoue
 *    (incident du 15/12/2026, contact@galya-events.fr). Le lien est repris de la boîte déjà reliée.
 * 2. Point de départ : une boîte ajoutée n'est lue qu'à partir de sa connexion. Ses e-mails antérieurs sont
 *    souvent des copies de l'ancienne boîte, avec d'autres identifiants Gmail : les relire recréerait les
 *    mêmes consultations en double.
 */

import { z } from "zod"
import type { PrismaClient } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { MAIL_SHADOW_CONNECTOR_TYPE } from "@/lib/integration/flags/platform-flag-names"

const linkConfigSchema = z.object({
  gmailMailboxId: z.string().min(1),
  sourcePartners: z.array(z.object({
    sourceId: z.string().min(1),
    partnerId: z.string().min(1),
  })).min(1),
})

export type ConsultationsMailboxLinkOutcome = "EXISTING" | "CREATED" | "NO_REFERENCE"

/**
 * Crée le lien de la boîte s'il manque. Rejouable : une boîte déjà reliée n'est jamais modifiée.
 * `NO_REFERENCE` : aucune boîte reliée dans cette société (admission non configurée), rien n'est créé.
 */
export async function ensureConsultationsMailboxLink(
  input: { companyId: string; mailboxId: string },
  db: PrismaClient = prisma
): Promise<ConsultationsMailboxLinkOutcome> {
  const { companyId, mailboxId } = input
  if (!companyId || !mailboxId) throw new Error("companyId et mailboxId requis")

  return db.$transaction(async (tx) => {
    // Deux liens pour une même boîte bloqueraient l'admission : création sérialisée par société.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`consultations-mailbox-link:${companyId}`}, 0))`

    const rows = await tx.integrationConnection.findMany({
      where: { companyId, connectorType: MAIL_SHADOW_CONNECTOR_TYPE, status: "ACTIVE", secretBackend: "LEGACY_GMAIL" },
      orderBy: { createdAt: "asc" },
      select: { config: true },
    })
    const links = rows.flatMap((row) => {
      const parsed = linkConfigSchema.safeParse(row.config)
      return parsed.success ? [parsed.data] : []
    })
    if (links.some((link) => link.gmailMailboxId === mailboxId)) return "EXISTING"
    const [reference] = links
    if (!reference) return "NO_REFERENCE"

    await tx.integrationConnection.create({
      data: {
        companyId,
        connectorType: MAIL_SHADOW_CONNECTOR_TYPE,
        displayName: "Consultations Gmail",
        status: "ACTIVE",
        secretBackend: "LEGACY_GMAIL",
        config: { gmailMailboxId: mailboxId, sourcePartners: reference.sourcePartners },
      },
    })
    return "CREATED"
  })
}

/** Date à partir de laquelle lire la boîte, ou `null` pour la première boîte de la société (fenêtre habituelle). */
export type MailboxReadFromPort = (input: { companyId: string; connectionId: string }) => Promise<Date | null>

export const prismaMailboxReadFrom: MailboxReadFromPort = async ({ companyId, connectionId }) => {
  const mailbox = await prisma.acquisitionGmailConnection.findFirst({
    where: { id: connectionId, companyId },
    select: { connectedAt: true },
  })
  if (!mailbox) return null
  const older = await prisma.acquisitionGmailConnection.findFirst({
    where: { companyId, id: { not: connectionId }, connectedAt: { lt: mailbox.connectedAt } },
    select: { id: true },
  })
  return older ? mailbox.connectedAt : null
}
