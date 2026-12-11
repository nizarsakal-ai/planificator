"use server"

import { auth } from "@/auth"
import { prisma } from "@/lib/prisma"
import { deleteOwnAccountImpl, type AccountDeletionResult } from "@/lib/account/account-deletion.core"
import { prismaAccountDeletionDeps } from "@/lib/account/account-deletion.prisma"
import { makeAvatarDeleter } from "@/lib/account/avatar-deletion"

// Lot 2b juridique : « Supprimer mon compte » depuis le profil (règles : account-deletion.core.ts ; base :
// account-deletion.prisma.ts).

// Photos de profil (chemin /api/fichiers/…) supprimées chez OVH.
const deleteAvatars = makeAvatarDeleter()

export async function deleteOwnAccount(formData: FormData): Promise<AccountDeletionResult> {
  return deleteOwnAccountImpl(
    {
      password: String(formData.get("password") ?? ""),
      confirmation: String(formData.get("confirmation") ?? ""),
    },
    prismaAccountDeletionDeps(prisma, async () => (await auth())?.user?.id ?? null, deleteAvatars),
  )
}
