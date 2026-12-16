/**
 * Chantiers proposés dans la galerie de contrôle (SUPER_ADMIN). Un chantier annulé suit la même règle qu'un chantier archivé.
 *
 * La liste de dépôt exclut les chantiers archivés (on n'y ajoute plus de photo). Mais un chantier archivé peut encore
 * porter des photos validées jamais envoyées : sans lui dans la liste, le bouton « Envoyer au client » est
 * inatteignable et le lot reste bloqué. On le rajoute donc, marqué « archivé », tant qu'il lui reste un envoi à faire.
 * L'envoi lui-même ne dépend pas du statut du chantier (route delivery-preview).
 */
import type { Prisma, PrismaClient } from "@prisma/client"

export interface ReviewWorksiteOption { id: string; name: string; clientName: string; cancelled?: boolean }

/** Photos validées en attente d'envoi : mêmes critères que le lot de la route d'envoi. */
export const AWAITING_DELIVERY_PHOTO: Prisma.WorksiteTruckPhotoWhereInput = {
  status: "PENDING", approvedAt: { not: null }, rejectRequestedAt: null, trashRequestedAt: null,
}

export async function listArchivedWorksitesAwaitingDelivery(db: Pick<PrismaClient, "worksite">, companyId: string): Promise<ReviewWorksiteOption[]> {
  const rows = await db.worksite.findMany({
    where: { companyId, status: { in: ["ARCHIVED", "CANCELLED"] }, truckPhotos: { some: AWAITING_DELIVERY_PHOTO } },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    take: 200,
    select: { id: true, name: true, status: true, client: { select: { name: true } } },
  })
  return rows.map((w) => ({ id: w.id, name: w.name, clientName: w.client.name, ...(w.status === "CANCELLED" ? { cancelled: true } : {}) }))
}

/** Liste de dépôt, puis chantiers archivés ayant un envoi en attente (sans doublon), marqués « archivé ». */
export function mergeReviewWorksites(active: readonly ReviewWorksiteOption[], archivedAwaiting: readonly ReviewWorksiteOption[]): ReviewWorksiteOption[] {
  const seen = new Set(active.map((w) => w.id))
  return [
    ...active.map((w) => ({ id: w.id, name: w.name, clientName: w.clientName })),
    ...archivedAwaiting.filter((w) => !seen.has(w.id)).map((w) => ({ id: w.id, name: `${w.name} (${w.cancelled ? "annulé" : "archivé"}, photos à envoyer)`, clientName: w.clientName })),
  ]
}
