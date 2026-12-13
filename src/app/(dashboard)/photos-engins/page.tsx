import { PageBanner } from "@/components/layout/PageBanner"
import type { Metadata } from "next"
import { notFound, redirect } from "next/navigation"
import { auth } from "@/auth"
import { isWorksitePhotosEnabled } from "@/lib/worksite-photos/feature-flag"
import { WorksitePhotoDomainError } from "@/lib/worksite-photos/photo.domain"
import { listPhotos, listUploadContext } from "@/lib/worksite-photos/photo.service"
import { listReviewPhotos, resolveSuperAdmin } from "@/lib/worksite-photos/photo-review.service"
import { listArchivedWorksitesAwaitingDelivery, mergeReviewWorksites } from "@/lib/worksite-photos/review-worksites"
import { prisma } from "@/lib/prisma"
import { productionPhotoDeps } from "@/lib/worksite-photos/photo.deps"
import { PhotosEnginsView } from "@/components/worksite-photos/PhotosEnginsView"
import { PhotosReviewGallery } from "@/components/worksite-photos/PhotosReviewGallery"

export const metadata: Metadata = { title: "Photos engins" }

/**
 * Page ouvrier (SPEC-WORKSITE-PHOTOS-001 §6.1) : tant que le drapeau est absent, la page n'existe pas (404).
 * Les chantiers proposés suivent les filtres d'affectation du rôle (D8) ; le serveur relit les droits à chaque envoi.
 * SUPER_ADMIN : galerie de contrôle en plus (LOT-ADMIN-REVIEW) ; l'autorité est relue en base par le service, pas par la page.
 */
export default async function PhotosEnginsPage() {
  if (!isWorksitePhotosEnabled()) notFound()
  const session = await auth()
  if (!session?.user) redirect("/login")
  const deps = productionPhotoDeps()
  try {
    const context = await listUploadContext(session, deps)
    const header = (
      <div className="space-y-3">
        <PageBanner theme="photosEngins" title="Photos engins" subtitle="Avant / Après chantier, rangées dans le dossier de chaque chantier" />
        <p className="text-sm text-slate-500">Avant / Après chantier — enregistrées dans le dossier du chantier sur le Drive de l&apos;entreprise. L&apos;envoi au client se fait à la main : choisissez un chantier, puis « Envoyer au client ».</p>
      </div>
    )
    if (context.role === "SUPER_ADMIN" && deps.reviewDb) {
      // SUPER_ADMIN : la galerie de contrôle d'abord ; l'ajout reste possible dans une section repliable secondaire.
      const reviewDeps = { reviewDb: deps.reviewDb, storage: deps.storage }
      const admin = await resolveSuperAdmin(session, reviewDeps)
      const [review, archivedAwaiting] = await Promise.all([
        listReviewPhotos(session, { worksiteId: null, filter: "ALL", cursor: null, limit: null }, reviewDeps),
        listArchivedWorksitesAwaitingDelivery(prisma, admin.companyId),
      ])
      return (
        <div className="space-y-6">
          {header}
          <PhotosReviewGallery worksites={mergeReviewWorksites(context.worksites, archivedAwaiting)} initialPage={review} />
          <details className="group rounded-lg border border-slate-200 bg-white">
            <summary className="cursor-pointer select-none px-4 py-3 text-sm font-semibold text-slate-700">Ajouter une photo</summary>
            <div className="px-4 pb-4"><PhotosEnginsView context={context} initialPhotos={[]} showList={false} /></div>
          </details>
        </div>
      )
    }
    const first = context.worksites[0]?.id ?? null
    const { photos } = first ? await listPhotos(session, { worksiteId: first, cursor: null, limit: "50" }, deps) : { photos: [] }
    return (
      <div className="space-y-6">
        {header}
        <PhotosEnginsView context={context} initialPhotos={photos} />
      </div>
    )
  } catch (error) {
    if (error instanceof WorksitePhotoDomainError && [401, 403, 404].includes(error.status)) redirect("/dashboard")
    throw error
  }
}
