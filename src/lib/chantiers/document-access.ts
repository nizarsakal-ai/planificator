/**
 * Périmètre des chantiers dont un utilisateur peut ouvrir les documents (`/api/documents/[id]`).
 * - Équipe interne : même règle que la fiche chantier (worksite-access.ts).
 * - Compte CLIENT : chantiers de SA fiche client, même règle que le portail client (`/mes-chantiers/[id]`) et que
 *   `/api/fichiers`. Sans fiche liée (ou rattachement ambigu) : aucun document.
 * Avant, un client voyait dans son portail les documents issus de pièces jointes d'e-mails, mais le lien menait à une
 * route réservée au back-office : le document ne s'ouvrait pas.
 */
import type { PrismaClient } from "@prisma/client"
import { resolveClientLink } from "@/lib/client-portal/client-link"
import { resolveWorksiteViewer, worksiteAccessWhere, type WorksiteScope } from "@/lib/chantiers/worksite-access"

export type DocumentAccessDb = Pick<PrismaClient, "clientProfile" | "client"> & Parameters<typeof resolveWorksiteViewer>[0]

export async function documentWorksiteScope(
  db: DocumentAccessDb,
  user: { id?: string | null; role?: string | null; companyId?: string | null; email?: string | null },
): Promise<WorksiteScope | null> {
  if (!user.id || !user.companyId) return null
  if (user.role === "CLIENT") {
    const link = await resolveClientLink(db, { id: user.id, companyId: user.companyId, email: user.email })
    return link.ok ? { clientId: link.clientId } : null
  }
  return worksiteAccessWhere(await resolveWorksiteViewer(db, user))
}
