"use server"
// Dossier salarié (17/12/2026) : saisie de la fin de validité d'une pièce depuis la fiche. Réservé aux habilités
// « documents RH » (capacité PUBLISH, comme la validation d'une pièce) ; la société vient toujours de la session.
import { revalidatePath } from "next/cache"
import { prisma } from "@/lib/prisma"
import { hrIdentity, hrOperator } from "@/lib/hr-documents/runtime"
import { parseExpiryDate } from "@/lib/hr-documents/dossier.core"
import { setDocumentExpiry } from "@/lib/hr-documents/dossier.service"

export async function setHrDocumentExpiryAction(documentId: string, raw: string): Promise<{ ok: boolean; error?: string }> {
  let identity
  try {
    identity = await hrIdentity()
    await hrOperator(identity, "PUBLISH")
  } catch {
    return { ok: false, error: "Accès refusé." }
  }
  if (typeof documentId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(documentId)) return { ok: false, error: "Document introuvable." }
  const value = typeof raw === "string" ? raw.trim() : ""
  const expiresAt = value === "" ? null : parseExpiryDate(value)
  if (value !== "" && !expiresAt) return { ok: false, error: "Date invalide." }
  const result = await setDocumentExpiry(prisma, { companyId: identity.companyId, actorUserId: identity.userId, documentId, expiresAt })
  if (!result.ok) return result
  revalidatePath(`/employes/${result.employeeId}`)
  revalidatePath("/employes")
  return { ok: true }
}
