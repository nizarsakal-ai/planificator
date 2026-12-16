/**
 * Galerie de contrôle : un chantier archivé qui porte encore des photos validées non envoyées reste sélectionnable,
 * sinon le bouton « Envoyer au client » est inatteignable (cas GOLF DU BOURGENAY, décembre 2026).
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import { AWAITING_DELIVERY_PHOTO, listArchivedWorksitesAwaitingDelivery, mergeReviewWorksites } from "@/lib/worksite-photos/review-worksites"

describe("chantiers proposés dans la galerie de contrôle", () => {
  it("fusion : chantiers actifs d'abord, archivés avec envoi en attente ensuite, marqués, sans doublon", () => {
    const active = [{ id: "a", name: "MAIRIE ALZONNE", clientName: "LAURALU", status: "COMPLETED" }]
    const archived = [{ id: "g", name: "GOLF DU BOURGENAY", clientName: "LAURALU" }, { id: "a", name: "MAIRIE ALZONNE", clientName: "LAURALU" }]
    assert.deepEqual(mergeReviewWorksites(active, archived), [
      { id: "a", name: "MAIRIE ALZONNE", clientName: "LAURALU" },
      { id: "g", name: "GOLF DU BOURGENAY (archivé, photos à envoyer)", clientName: "LAURALU" },
    ])
    assert.deepEqual(mergeReviewWorksites(active, []), [{ id: "a", name: "MAIRIE ALZONNE", clientName: "LAURALU" }])
  })
  it("requête : société de session, chantiers archivés ayant au moins une photo validée en attente d'envoi", async () => {
    const calls: unknown[] = []
    const db = { worksite: { findMany: async (args: unknown) => { calls.push(args); return [{ id: "g", name: "GOLF", status: "ARCHIVED", client: { name: "LAURALU" } }, { id: "h", name: "HALL", status: "CANCELLED", client: { name: "LAURALU" } }] } } }
    const rows = await listArchivedWorksitesAwaitingDelivery(db as never, "company-1")
    assert.deepEqual(rows, [{ id: "g", name: "GOLF", clientName: "LAURALU" }, { id: "h", name: "HALL", clientName: "LAURALU", cancelled: true }])
    assert.equal(mergeReviewWorksites([], rows)[1].name, "HALL (annulé, photos à envoyer)")
    const where = (calls[0] as { where: Record<string, unknown> }).where
    assert.deepEqual(where, { companyId: "company-1", status: { in: ["ARCHIVED", "CANCELLED"] }, truckPhotos: { some: AWAITING_DELIVERY_PHOTO } })
    assert.deepEqual(AWAITING_DELIVERY_PHOTO, { status: "PENDING", approvedAt: { not: null }, rejectRequestedAt: null, trashRequestedAt: null })
  })
  it("mêmes critères que le lot de la route d'envoi ; page et bouton branchés", () => {
    const route = readFileSync("src/app/api/worksite-photos/worksites/[worksiteId]/delivery-preview/route.ts", "utf8")
    assert.match(route, /status: "PENDING", approvedAt: \{ not: null \}, rejectRequestedAt: null, trashRequestedAt: null/)
    assert.doesNotMatch(route, /ARCHIVED/, "l'envoi ne dépend pas du statut du chantier")
    const page = readFileSync("src/app/(dashboard)/photos-engins/page.tsx", "utf8")
    assert.match(page, /mergeReviewWorksites\(context\.worksites, archivedAwaiting\)/)
    const gallery = readFileSync("src/components/worksite-photos/PhotosReviewGallery.tsx", "utf8")
    assert.match(gallery, /worksiteId && \(filter === "APPROVED" \|\| filter === "ALL"\) && \(/)
  })
})
