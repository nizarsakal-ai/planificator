"use server"

/**
 * Planificator Pilote, lot S2 — action « Vérifié » de la file de contrôle. Réservée au super-administrateur, relu en
 * base (compte actif, rôle SUPER_ADMIN), jamais d'après la seule session. N'écrit qu'une trace dans `pilot_review_checks`.
 */
import { revalidatePath } from "next/cache"
import { auth } from "@/auth"
import { prisma } from "@/lib/prisma"
import { serverNow } from "@/lib/billing/clock"
import { parseCheckInput } from "@/lib/pilot-mission/review-queue.core"
import { markChecked } from "@/lib/pilot-mission/review-queue.queries"

export async function markReviewChecked(input: { companyId: string; kind: string; targetId: string; version: string }): Promise<{ success: true } | { error: string }> {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return { error: "Session expirée : reconnectez-vous." }
  const account = await prisma.user.findUnique({ where: { id: userId }, select: { active: true, role: true } })
  if (!account?.active || account.role !== "SUPER_ADMIN") return { error: "Réservé au super-administrateur." }
  const parsed = parseCheckInput(input)
  if (!parsed) return { error: "Élément invalide." }
  const r = await markChecked(prisma, parsed, userId, serverNow())
  if (!r.ok) return { error: r.message }
  revalidatePath("/file-de-controle")
  return { success: true }
}
