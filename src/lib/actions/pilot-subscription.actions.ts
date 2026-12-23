"use server"
// Planificator Pilote, lot S4 : abonnements et préparation des brouillons mensuels. Super-administrateur, module Factures actif,
// société de la session = société qui facture le service.
import { revalidatePath } from "next/cache"
import { prisma } from "@/lib/prisma"
import { BillingAccessError, billingAccessMessage, requireBillingAdmin } from "@/lib/billing/access"
import { parseSubscriptionInput } from "@/lib/pilot-mission/subscription.core"
import { prepareMonthlyDrafts, saveSubscription, type PrepareSummary } from "@/lib/pilot-mission/subscription.service"

type Result<T = Record<never, never>> = ({ ok: true } & T) | { ok: false; error: string }

async function superAdminContext(): Promise<{ companyId: string; userId: string }> {
  const c = await requireBillingAdmin()
  const u = await prisma.user.findUnique({ where: { id: c.userId }, select: { role: true, active: true } })
  if (!u?.active || u.role !== "SUPER_ADMIN") throw new BillingAccessError("FORBIDDEN")
  return { companyId: c.companyId, userId: c.userId }
}

function failure(error: unknown): { ok: false; error: string } {
  if (error instanceof BillingAccessError) return { ok: false, error: billingAccessMessage(error.reason) }
  console.error("[pilote] abonnement en échec", error instanceof Error ? error.name : "erreur")
  return { ok: false, error: "Erreur serveur, réessayez." }
}

export async function savePilotSubscription(raw: { clientCompanyId?: unknown; offer?: unknown; worksiteId?: unknown }): Promise<Result> {
  const p = parseSubscriptionInput(raw ?? {})
  if (!p.ok) return p
  try {
    const ctx = await superAdminContext()
    const r = await saveSubscription(prisma, ctx, p.value, new Date())
    if (r.ok) revalidatePath("/abonnements-pilote")
    return r
  } catch (e) { return failure(e) }
}

export async function preparePilotDrafts(): Promise<Result<{ summary: PrepareSummary }>> {
  try {
    const ctx = await superAdminContext()
    const summary = await prepareMonthlyDrafts(prisma, ctx, new Date())
    revalidatePath("/abonnements-pilote"); revalidatePath("/factures", "layout")
    return { ok: true, summary }
  } catch (e) { return failure(e) }
}
