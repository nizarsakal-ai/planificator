"use server"
// Server Actions du dépôt délégué de factures clients (SPEC-INVOICE-IMPORT-001 §12) : enveloppes fines — habilitation de dépôt,
// zod strict, société de session. Aucune action de validation : l'import reste validé par l'administrateur.
import { revalidatePath } from "next/cache"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { requireInvoiceDeposit, type DepositContext } from "@/lib/invoice-import/deposit-access"
import { addDepositFile, cancelDeposit, createDeposit, updateDepositRows, type DepositRowPatch } from "@/lib/invoice-import/deposit.service"
import { MAX_UPLOAD_BYTES, type AddFileResult } from "@/lib/invoice-import/import.service"

type Result<T = Record<never, never>> = ({ ok: true } & T) | { ok: false; error: string }
const denied = "Opération refusée ou accès indisponible."
const idSchema = z.string().trim().min(1).max(64)
const versionSchema = z.number().int().min(0).max(1_000_000)
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => !Number.isNaN(new Date(`${s}T00:00:00Z`).getTime()), "Date invalide").nullable()
const centsSchema = z.string().regex(/^\d{1,12}$/).nullable()

async function run<T>(fn: (ctx: DepositContext) => Promise<Result<T>>): Promise<Result<T>> {
  let ctx: DepositContext
  try { ctx = await requireInvoiceDeposit() } catch { return { ok: false, error: denied } }
  try {
    return await fn(ctx)
  } catch (error) {
    console.error("[invoice-deposit] action échouée", error instanceof Error ? error.name : "erreur")
    return { ok: false, error: "Une erreur est survenue. Réessayez." }
  }
}

export async function createInvoiceDepositAction(): Promise<Result<{ id: string }>> {
  return run(async (ctx) => ({ ok: true, ...(await createDeposit(prisma, ctx)) }))
}

/** Un fichier par appel (limite de taille d'une requête) : le navigateur enchaîne les appels. */
export async function addInvoiceDepositFileAction(formData: FormData): Promise<Result<AddFileResult>> {
  const id = idSchema.safeParse(formData.get("batchId"))
  const file = formData.get("file")
  if (!id.success || !(file instanceof File)) return { ok: false, error: "Demande invalide." }
  if (file.size === 0 || file.size > MAX_UPLOAD_BYTES) return { ok: false, error: "Fichier vide ou trop volumineux." }
  return run(async (ctx) => {
    const r = await addDepositFile(prisma, ctx, id.data, { name: file.name.slice(0, 200), data: Buffer.from(await file.arrayBuffer()) })
    if (!r.ok) return r
    revalidatePath(`/depot-factures-clients/${id.data}`)
    return { ok: true, ...r.value }
  })
}

const patchSchema = z.object({
  id: z.string().uuid(),
  kind: z.enum(["INVOICE", "CREDIT_NOTE"]).optional(), number: z.string().trim().max(64).optional(), clientName: z.string().trim().max(200).optional(),
  issueDate: dateSchema.optional(), dueDate: dateSchema.optional(), htCents: centsSchema.optional(), vatCents: centsSchema.optional(), ttcCents: centsSchema.optional(),
  excluded: z.boolean().optional(),
}).strict()
export async function updateInvoiceDepositRowsAction(batchId: unknown, version: unknown, raw: unknown): Promise<Result> {
  const id = idSchema.safeParse(batchId), v = versionSchema.safeParse(version), p = z.array(patchSchema).min(1).max(200).safeParse(raw)
  if (!id.success || !v.success) return { ok: false, error: "Demande invalide." }
  if (!p.success) return { ok: false, error: "Valeur invalide (date ou montant)." }
  return run(async (ctx) => {
    const r = await updateDepositRows(prisma, ctx, id.data, v.data, p.data as DepositRowPatch[])
    if (!r.ok) return r
    revalidatePath(`/depot-factures-clients/${id.data}`)
    return { ok: true }
  })
}

export async function cancelInvoiceDepositAction(batchId: unknown): Promise<Result> {
  const id = idSchema.safeParse(batchId)
  if (!id.success) return { ok: false, error: "Demande invalide." }
  return run(async (ctx) => {
    const r = await cancelDeposit(prisma, ctx, id.data)
    if (!r.ok) return r
    revalidatePath("/depot-factures-clients")
    return { ok: true }
  })
}
