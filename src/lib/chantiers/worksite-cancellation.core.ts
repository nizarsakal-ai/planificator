/**
 * Annulation d'un chantier (demande du 16/12/2026).
 *
 * - Le chantier est conservé avec le statut CANCELLED : rien n'est effacé (documents, photos, pointages, devis, factures).
 * - Les affectations à venir sont retirées : les équipes redeviennent libres. Les jours passés restent au planning. La journée en
 *   cours est retirée elle aussi, sauf si quelqu'un y a déjà pointé ; une affectation signée n'est jamais retirée.
 * - Les chefs d'équipe concernés sont prévenus dans l'application (aucun courriel).
 * - Aucun devis ni aucune facture n'est créé, modifié ou annulé ici.
 * - La remise en route redonne le statut « Planifié » ; les équipes sont à réaffecter.
 */
import type { Prisma } from "@prisma/client"
import type { CoreResult, WriteActor } from "@/lib/actions/write-actor"

export const CANCEL_REASON_MAX = 500
/** Un chantier terminé ou archivé a eu lieu : il ne s'annule pas. */
const CANCELLABLE = ["PLANNED", "IN_PROGRESS", "EXTENDED", "DELAYED"] as const

export function canCancelWorksite(status: string): boolean {
  return (CANCELLABLE as readonly string[]).includes(status)
}

export const CANCELLED_WORKSITE_MESSAGE = "Ce chantier est annulé. Remettez-le en route avant de le modifier."

type Tx = Pick<Prisma.TransactionClient, "worksite" | "assignment" | "timeclock" | "team" | "notification" | "historyLog">
const DAY_MS = 86_400_000
const ko = (code: "VALIDATION" | "WORKSITE_NOT_FOUND", message: string) => ({ ok: false as const, code, details: { message } })

/** `todayYmd` : jour civil à Paris (AAAA-MM-JJ). À appeler dans une transaction. */
export async function cancelWorksiteCore(
  tx: Tx,
  input: { worksiteId: string; reason: string; todayYmd: string },
  actor: WriteActor
): Promise<CoreResult<{ removedDays: number }>> {
  const reason = input.reason.trim()
  if (!reason) return ko("VALIDATION", "Indiquez le motif de l'annulation.")
  if (reason.length > CANCEL_REASON_MAX) return ko("VALIDATION", `Motif trop long (${CANCEL_REASON_MAX} caractères maximum).`)

  const worksite = await tx.worksite.findFirst({
    where: { id: input.worksiteId, companyId: actor.companyId },
    select: { id: true, name: true, status: true },
  })
  if (!worksite) return ko("WORKSITE_NOT_FOUND", "Chantier introuvable.")
  if (worksite.status === "CANCELLED") return ko("VALIDATION", "Ce chantier est déjà annulé.")
  if (!canCancelWorksite(worksite.status)) return ko("VALIDATION", "Un chantier terminé ou archivé ne peut pas être annulé.")

  // Écriture conditionnée au statut lu : deux annulations simultanées n'en font qu'une.
  const updated = await tx.worksite.updateMany({
    where: { id: worksite.id, companyId: actor.companyId, status: worksite.status },
    data: { status: "CANCELLED", delayedUntil: null },
  })
  if (updated.count !== 1) return ko("VALIDATION", "Le chantier a été modifié entre-temps. Rechargez la page.")

  const today = new Date(`${input.todayYmd}T00:00:00.000Z`)
  const workedToday = await tx.timeclock.count({ where: { worksiteId: worksite.id, date: today } })
  const from = workedToday > 0 ? new Date(today.getTime() + DAY_MS) : today
  const upcoming = await tx.assignment.findMany({
    where: { worksiteId: worksite.id, date: { gte: from }, signature: null },
    select: { id: true, teamId: true, date: true },
  })
  if (upcoming.length > 0) await tx.assignment.deleteMany({ where: { id: { in: upcoming.map((a) => a.id) } } })

  const teamIds = [...new Set(upcoming.map((a) => a.teamId))]
  const teams = teamIds.length > 0
    ? await tx.team.findMany({ where: { id: { in: teamIds }, companyId: actor.companyId }, select: { leader: { select: { userId: true } } } })
    : []
  const leaders = [...new Set(teams.flatMap((t) => (t.leader?.userId ? [t.leader.userId] : [])))]
  if (leaders.length > 0) {
    await tx.notification.createMany({
      data: leaders.map((userId) => ({
        userId, companyId: actor.companyId, type: "WORKSITE_UPDATED" as const,
        title: `Chantier annulé — ${worksite.name}`,
        message: `Le chantier ${worksite.name} est annulé : votre équipe n'y est plus affectée. Motif : ${reason}`,
        link: "/planning",
      })),
    })
  }

  await tx.historyLog.create({
    data: {
      companyId: actor.companyId, worksiteId: worksite.id, actorId: actor.actorUserId,
      action: "STATUS_CHANGED", entityType: "Worksite", entityId: worksite.id,
      detail: `Chantier annulé. Motif : ${reason}`,
      oldValue: {
        status: worksite.status,
        // Trace des jours retirés : permet de savoir qui était prévu, et quand.
        removedAssignments: upcoming.map((a) => ({ teamId: a.teamId, date: a.date.toISOString().slice(0, 10) })),
      },
      newValue: { status: "CANCELLED", reason },
    },
  })
  return { ok: true, data: { removedDays: upcoming.length } }
}

/** Remise en route : CANCELLED → PLANNED (la tâche quotidienne le démarre si sa date de début est arrivée). */
export async function restoreWorksiteCore(tx: Tx, input: { worksiteId: string }, actor: WriteActor): Promise<CoreResult<{ worksiteId: string }>> {
  const updated = await tx.worksite.updateMany({
    where: { id: input.worksiteId, companyId: actor.companyId, status: "CANCELLED" },
    data: { status: "PLANNED" },
  })
  if (updated.count !== 1) return ko("VALIDATION", "Ce chantier n'est pas annulé.")
  await tx.historyLog.create({
    data: {
      companyId: actor.companyId, worksiteId: input.worksiteId, actorId: actor.actorUserId,
      action: "STATUS_CHANGED", entityType: "Worksite", entityId: input.worksiteId,
      detail: "Chantier remis en route après annulation", oldValue: { status: "CANCELLED" }, newValue: { status: "PLANNED" },
    },
  })
  return { ok: true, data: { worksiteId: input.worksiteId } }
}

/** Motif et date de la dernière annulation, lus dans le journal. */
export function readCancellation(log: { createdAt: Date; newValue: unknown } | null): { date: Date; reason: string } | null {
  const v = log?.newValue
  if (!log || !v || typeof v !== "object" || !("reason" in v) || typeof v.reason !== "string") return null
  return { date: log.createdAt, reason: v.reason }
}
