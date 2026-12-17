// Dossier salarié (17/12/2026) — lecture des pièces et suivi de leur fin de validité par une échéance.
import type { Prisma, PrismaClient } from "@prisma/client"
import { categoryDefinition, categoryLabel } from "./catalog"
import { buildDossier, pieceRequestBody, type Dossier, type DossierDoc } from "./dossier.core"

type Db = Pick<PrismaClient, "hrDocument">
const LISTED = ["RECEIVED", "READY", "REVIEWED", "PUBLISHED"]
const iso = (d: Date) => d.toISOString().slice(0, 10)

/** Dossiers des salariés donnés (une seule requête). */
export async function loadDossiers(db: Db, companyId: string, employees: readonly { id: string; jobTitle: string | null }[], today: string): Promise<Map<string, Dossier>> {
  const out = new Map<string, Dossier>()
  if (employees.length === 0) return out
  const rows = await db.hrDocument.findMany({
    where: { companyId, employeeId: { in: employees.map((e) => e.id) }, status: { in: LISTED } },
    select: { id: true, employeeId: true, category: true, status: true, title: true, period: true, expiresAt: true, createdAt: true },
  })
  const byEmployee = new Map<string, DossierDoc[]>()
  for (const r of rows) {
    const list = byEmployee.get(r.employeeId) ?? []
    list.push({ id: r.id, category: r.category, status: r.status, title: r.title, period: r.period, expiresAt: r.expiresAt ? iso(r.expiresAt) : null, createdAt: r.createdAt.toISOString() })
    byEmployee.set(r.employeeId, list)
  }
  for (const e of employees) out.set(e.id, buildDossier({ jobTitle: e.jobTitle, docs: byEmployee.get(e.id) ?? [], today }))
  return out
}

/** Demandes de pièce encore ouvertes, par libellé de pièce (date AAAA-MM-JJ de la plus récente). */
export async function openPieceRequests(db: Pick<PrismaClient, "hrMessage">, companyId: string, employeeId: string, labels: readonly string[]): Promise<Record<string, string>> {
  const rows = await db.hrMessage.findMany({
    where: { companyId, employeeId, kind: "REQUEST", requestStatus: "OPEN" },
    select: { body: true, createdAt: true }, orderBy: { createdAt: "desc" }, take: 200,
  })
  const out: Record<string, string> = {}
  for (const label of labels) {
    const hit = rows.find((r) => r.body === pieceRequestBody(label))
    if (hit) out[label] = iso(hit.createdAt)
  }
  return out
}

/** Nombre de pièces déposées qui attendent une vérification (« À ranger »). */
export async function countToSort(db: Db, companyId: string): Promise<number> {
  return db.hrDocument.count({ where: { companyId, status: { in: ["RECEIVED", "READY"] } } })
}

export type ExpiryResult = { ok: true; employeeId: string } | { ok: false; error: string }

/**
 * Fixe (ou efface) la fin de validité d'une pièce et tient à jour l'échéance liée : les rappels à 30 j, 7 j et le jour J
 * partent alors tout seuls (cron des échéances). Une date effacée retire l'échéance et ses rappels.
 */
export async function setDocumentExpiry(
  db: Pick<PrismaClient, "$transaction">, input: { companyId: string; actorUserId: string; documentId: string; expiresAt: string | null },
): Promise<ExpiryResult> {
  return db.$transaction(async (tx: Prisma.TransactionClient): Promise<ExpiryResult> => {
    const doc = await tx.hrDocument.findFirst({ where: { id: input.documentId, companyId: input.companyId }, select: { id: true, employeeId: true, category: true } })
    if (!doc) return { ok: false, error: "Document introuvable." }
    if (!categoryDefinition(doc.category)?.expires) return { ok: false, error: "Ce type de document n'a pas de date de fin." }
    const date = input.expiresAt ? new Date(`${input.expiresAt}T00:00:00Z`) : null
    await tx.hrDocument.update({ where: { id: doc.id }, data: { expiresAt: date } })
    const deadline = await tx.employeeDeadline.findFirst({ where: { companyId: input.companyId, documentId: doc.id }, select: { id: true } })
    if (date && deadline) {
      await tx.employeeDeadline.update({ where: { id: deadline.id }, data: { dueDate: date, label: categoryLabel(doc.category) } })
    } else if (date) {
      await tx.employeeDeadline.create({ data: { companyId: input.companyId, employeeId: doc.employeeId, label: categoryLabel(doc.category), dueDate: date, documentId: doc.id, createdById: input.actorUserId } })
    } else if (deadline) {
      await tx.employeeDeadlineReminder.deleteMany({ where: { deadlineId: deadline.id, companyId: input.companyId } })
      await tx.employeeDeadline.delete({ where: { id: deadline.id } })
    }
    return { ok: true, employeeId: doc.employeeId }
  })
}
