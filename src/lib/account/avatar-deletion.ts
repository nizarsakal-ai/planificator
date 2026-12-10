/**
 * Effacement des photos de profil à la suppression d'un compte : chemin `/api/fichiers/…` → objet OVH supprimé ;
 * adresse Cloudinary → image détruite chez Cloudinary ; toute autre adresse est ignorée (jamais d'effacement au hasard).
 */
import { cloudinaryPublicIdFromUrl } from "@/lib/account/account-deletion.core"
import { deleteLegacyFileByUrl } from "@/lib/storage/legacy-files"
import { getObjectStorage, type ObjectStorage } from "@/lib/storage/object-storage"

export interface AvatarDeletionDeps {
  storage?: () => ObjectStorage
  destroyCloudinaryImage: (publicId: string) => Promise<void>
}

export function makeAvatarDeleter(deps: AvatarDeletionDeps): (urls: string[]) => Promise<void> {
  const storage = deps.storage ?? getObjectStorage
  return async (urls) => {
    for (const url of urls) {
      if (await deleteLegacyFileByUrl(url, storage)) continue
      const publicId = cloudinaryPublicIdFromUrl(url)
      if (publicId) await deps.destroyCloudinaryImage(publicId)
    }
  }
}
