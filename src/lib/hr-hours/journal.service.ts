/**
 * Heures RH, lot 8 : lecture du journal d'activité du module. Lecture seule, bornée par la société du contexte (session)
 * et par la liste fermée des entités des heures RH : aucune écriture d'un autre module n'est montrée. Les valeurs avant /
 * après (`oldValue`, `newValue`) ne sont pas lues : seul le libellé déjà rédigé par chaque écriture est affiché.
 */
import type { PrismaClient } from "@prisma/client"
import { addDays, localToUtc } from "@/lib/hr-hours/hr-hours.core"
import { companyTimeZone } from "@/lib/hr-hours/hr-hours.service"
import { JOURNAL_PAGE_SIZE, journalTypes, pageCount, type JournalFilter } from "@/lib/hr-hours/journal.core"

export interface JournalRow { id: string; at: Date; actor: string; action: string; entityType: string | null; detail: string }
export interface JournalView { rows: JournalRow[]; total: number; page: number; pages: number; timeZone: string }

export async function listHrJournal(db: PrismaClient, companyId: string, filter: JournalFilter): Promise<JournalView> {
  const timeZone = await companyTimeZone(db, companyId)
  const createdAt = {
    ...(filter.from ? { gte: localToUtc(filter.from, 0, timeZone) } : {}),
    ...(filter.to ? { lt: localToUtc(addDays(filter.to, 1), 0, timeZone) } : {}),
  }
  const where = { companyId, entityType: { in: [...journalTypes(filter)] }, ...(filter.from || filter.to ? { createdAt } : {}) }
  const total = await db.historyLog.count({ where })
  const pages = pageCount(total), page = Math.min(filter.page, pages)
  const logs = await db.historyLog.findMany({
    where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (page - 1) * JOURNAL_PAGE_SIZE, take: JOURNAL_PAGE_SIZE,
    select: { id: true, createdAt: true, actorId: true, action: true, entityType: true, detail: true },
  })
  const actorIds = [...new Set(logs.map((l) => l.actorId))]
  const users = actorIds.length === 0 ? [] : await db.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true, email: true } })
  const nameOf = new Map(users.map((u) => [u.id, (u.name ?? "").trim() || u.email]))
  return {
    rows: logs.map((l) => ({ id: l.id, at: l.createdAt, actor: nameOf.get(l.actorId) ?? "Compte supprimé", action: String(l.action), entityType: l.entityType, detail: (l.detail ?? "").slice(0, 400) })),
    total, page, pages, timeZone,
  }
}
