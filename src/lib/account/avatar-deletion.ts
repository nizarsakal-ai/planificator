/**
 * Effacement des photos de profil à la suppression d'un compte : chemin `/api/fichiers/…` → objet OVH supprimé ;
 * toute autre adresse est ignorée (jamais d'effacement au hasard).
 */
import { deleteLegacyFileByUrl } from "@/lib/storage/legacy-files"
import { getObjectStorage, type ObjectStorage } from "@/lib/storage/object-storage"

export interface AvatarDeletionDeps {
  storage?: () => ObjectStorage
}

export function makeAvatarDeleter(deps: AvatarDeletionDeps = {}): (urls: string[]) => Promise<void> {
  const storage = deps.storage ?? getObjectStorage
  return async (urls) => {
    for (const url of urls) {
      await deleteLegacyFileByUrl(url, storage)
    }
  }
}
