"use server"
// Lots PA1-PA2 — actions de la transmission par plateforme agréée : administrateur facturation, société de la session.
import { revalidatePath } from "next/cache"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { BillingAccessError, billingAccessMessage, requireBillingAdmin } from "@/lib/billing/access"
import { DocumentIntegrityError } from "@/lib/billing/document-integrity"
import { declareInvoiceCollected, getTransmission, transmitInvoice, type TransmissionView } from "@/lib/billing/einvoice/transmission.service"
import { disconnectSuperPdp } from "@/lib/billing/einvoice/superpdp-oauth"

const idSchema = z.string().trim().min(1).max(64)
type Result<T> = ({ ok: true } & T) | { ok: false; error: string }

function failure(error: unknown): { ok: false; error: string } {
  if (error instanceof BillingAccessError) return { ok: false, error: billingAccessMessage(error.reason) }
  if (error instanceof DocumentIntegrityError) return { ok: false, error: `Pièce ${error.documentNumber} refusée : totaux enregistrés différents du recalcul des lignes.` }
  console.error("[facture-electronique] action en échec", error instanceof Error ? error.name : "erreur")
  return { ok: false, error: "Erreur serveur, réessayez." }
}

export async function getEInvoiceTransmissionAction(invoiceId: unknown): Promise<Result<{ view: TransmissionView }>> {
  const id = idSchema.safeParse(invoiceId)
  if (!id.success) return { ok: false, error: "Facture introuvable." }
  try {
    const c = await requireBillingAdmin()
    return { ok: true, view: await getTransmission(prisma, c.companyId, id.data) }
  } catch (e) { return failure(e) }
}

export async function transmitEInvoiceAction(invoiceId: unknown): Promise<Result<{ label: string }>> {
  const id = idSchema.safeParse(invoiceId)
  if (!id.success) return { ok: false, error: "Facture introuvable." }
  try {
    const c = await requireBillingAdmin()
    const r = await transmitInvoice(prisma, c.companyId, id.data)
    if (!r.ok) return r
    revalidatePath(`/factures/${id.data}`)
    return { ok: true, label: r.status?.label ?? "Déposée sur la plateforme" }
  } catch (e) { return failure(e) }
}

/** Lot PA4 — déclare « encaissée » une facture déposée et payée en totalité. */
export async function declareEInvoiceCollectedAction(invoiceId: unknown): Promise<Result<{ already: boolean }>> {
  const id = idSchema.safeParse(invoiceId)
  if (!id.success) return { ok: false, error: "Facture introuvable." }
  try {
    const c = await requireBillingAdmin()
    const r = await declareInvoiceCollected(prisma, c.companyId, id.data)
    if (!r.ok) return r
    revalidatePath(`/factures/${id.data}`)
    return { ok: true, already: r.already }
  } catch (e) { return failure(e) }
}

/** Lot PA2 — déconnexion du compte Super PDP de la société de session. */
export async function disconnectSuperPdpAction(): Promise<Result<{ message: string }>> {
  try {
    const c = await requireBillingAdmin()
    const r = await disconnectSuperPdp(prisma, { companyId: c.companyId, userId: c.userId })
    revalidatePath("/factures", "layout")
    return { ok: true, message: r.message }
  } catch (e) { return failure(e) }
}
