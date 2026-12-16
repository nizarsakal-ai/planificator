/**
 * Annulation d'un chantier (demande du 16/12/2026).
 *
 * - Le chantier est conservé avec le statut CANCELLED : rien n'est effacé (documents, photos, pointages, devis, factures).
 * - Les affectations à venir sont retirées : les équipes redeviennent libres. Les jours passés restent au planning. La journée en
 *   cours est retirée elle aussi, sauf si quelqu'un y a déjà pointé ; une affectation signée n'est jamais retirée.
 * - Tout le parcours suit (worksite-cancellation-impact.ts) : tournées et matériel réservés sont annulés ; logement, location et
 *   commandes deviennent des tâches urgentes, car l'annulation dépend de quelqu'un d'autre.
 * - Les chefs d'équipe concernés sont prévenus dans l'application (aucun courriel).
 * - Aucun devis ni aucune facture n'est créé, modifié ou annulé ici.
 * - La remise en route redonne le statut « Planifié » ; les équipes, tournées et réservations de matériel sont à refaire,
 *   et les demandes d'annulation encore ouvertes sont retirées.
 */
import type { Prisma } from "@prisma/client"
import type { CoreResult, WriteActor } from "@/lib/actions/write-actor"
import { CANCEL_REASON_MAX, canCancelWorksite } from "./worksite-cancellation-policy"
import { writeVehicleAudit } from "@/lib/vehicules/v3/v3-audit"
import { loadCancellationImpact, type ImpactTx } from "./worksite-cancellation-impact"

type Tx = ImpactTx & Pick<Prisma.TransactionClient, "worksite" | "employee" | "user" | "team" | "notification" | "historyLog" | "task" | "vehicleTour" | "vehicleAuditLog" | "equipmentBooking" | "$executeRaw">
const ko = (code: "VALIDATION" | "WORKSITE_NOT_FOUND", message: string) => ({ ok: false as const, code, details: { message } })

/** `todayYmd` : jour civil à Paris (AAAA-MM-JJ). À appeler dans une transaction. */
export async function cancelWorksiteCore(
  tx: Tx,
  input: { worksiteId: string; reason: string; todayYmd: string },
  actor: WriteActor
): Promise<CoreResult<{ followUps: number }>> {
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

  // Même verrou que la création et le départ d'une tournée : aucune ne démarre pendant l'annulation.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`vehicle-tours:${actor.companyId}`}, 0))`
  const impact = await loadCancellationImpact(tx, { worksiteId: worksite.id, companyId: actor.companyId, todayYmd: input.todayYmd })
  const upcoming = impact.assignments
  if (upcoming.length > 0) await tx.assignment.deleteMany({ where: { id: { in: upcoming.map((a) => a.id) } } })

  const user = await tx.user.findUnique({ where: { id: actor.actorUserId }, select: { name: true } })
  for (const t of impact.tours) {
    const r = await tx.vehicleTour.updateMany({
      where: { id: t.id, companyId: actor.companyId, status: "PLANNED", revision: t.revision },
      data: { status: "CANCELLED", revision: { increment: 1 } },
    })
    // Annule toute la transaction : jamais un chantier annulé avec une tournée à moitié traitée.
    if (r.count !== 1) throw new Error("WORKSITE_CANCEL_CONFLICT: tour")
    await writeVehicleAudit(tx, {
      companyId: actor.companyId, truckId: t.truckId, actorId: actor.actorUserId, actorNameSnapshot: user?.name ?? "",
      action: "TOUR_CANCEL", entityType: "VehicleTour", entityId: t.id, outcome: "DONE", detail: { reason: `Chantier annulé : ${worksite.name}`, previousRevision: t.revision },
    })
  }
  if (impact.equipment.length > 0) {
    const r = await tx.equipmentBooking.updateMany({
      where: { id: { in: impact.equipment.map((e) => e.id) }, companyId: actor.companyId, status: "RESERVED" }, data: { status: "CANCELLED" },
    })
    if (r.count !== impact.equipment.length) throw new Error("WORKSITE_CANCEL_CONFLICT: equipment")
  }
  const followUpTaskIds: string[] = []
  for (const f of impact.followUps) {
    const task = await tx.task.create({
      data: { companyId: actor.companyId, worksiteId: worksite.id, title: f.title, description: `Chantier annulé : ${worksite.name}\n${f.description}`.slice(0, 2000), priority: "HIGH", dueDate: f.dueDate, createdById: actor.actorUserId },
      select: { id: true },
    })
    followUpTaskIds.push(task.id)
  }

  const teamIds = [...new Set(upcoming.map((a) => a.teamId))]
  const teams = teamIds.length > 0
    ? await tx.team.findMany({ where: { id: { in: teamIds }, companyId: actor.companyId }, select: { leader: { select: { userId: true } } } })
    : []
  const leaders = [...new Set(teams.flatMap((t) => (t.leader?.userId ? [t.leader.userId] : [])))]
  const driverIds = [...new Set(impact.tours.flatMap((t) => (t.chauffeurId ? [t.chauffeurId] : [])))]
  const driverAccounts = driverIds.length > 0 ? await tx.employee.findMany({ where: { id: { in: driverIds }, companyId: actor.companyId }, select: { userId: true } }) : []
  const drivers = [...new Set(driverAccounts.flatMap((e) => (e.userId ? [e.userId] : [])))].filter((u) => !leaders.includes(u))
  if (drivers.length > 0) {
    await tx.notification.createMany({
      data: drivers.map((userId) => ({
        userId, companyId: actor.companyId, type: "WORKSITE_UPDATED" as const,
        title: `Tournée annulée — ${worksite.name}`, message: `Le chantier ${worksite.name} est annulé : la tournée prévue n'a plus lieu.`, link: "/planning",
      })),
    })
  }
  if (leaders.length > 0) {
    await tx.notification.createMany({
      data: leaders.map((userId) => ({
        userId, companyId: actor.companyId, type: "WORKSITE_UPDATED" as const,
        title: `Chantier annulé — ${worksite.name}`,
        message: `Le chantier ${worksite.name} est annulé : votre équipe n'y est plus affectée${impact.tours.length > 0 ? " et la tournée prévue n'a plus lieu" : ""}. Motif : ${reason}`,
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
        cancelledTourIds: impact.tours.map((t) => t.id),
        cancelledEquipmentBookingIds: impact.equipment.map((e) => e.id),
      },
      newValue: { status: "CANCELLED", reason, followUpTaskIds },
    },
  })
  return { ok: true, data: { followUps: followUpTaskIds.length } }
}

/** Remise en route : CANCELLED → PLANNED (la tâche quotidienne le démarre si sa date de début est arrivée). */
export async function restoreWorksiteCore(tx: Tx, input: { worksiteId: string }, actor: WriteActor): Promise<CoreResult<{ worksiteId: string }>> {
  const updated = await tx.worksite.updateMany({
    where: { id: input.worksiteId, companyId: actor.companyId, status: "CANCELLED" },
    data: { status: "PLANNED" },
  })
  if (updated.count !== 1) return ko("VALIDATION", "Ce chantier n'est pas annulé.")
  // Les demandes encore ouvertes n'ont plus lieu d'être : les laisser ferait annuler un logement redevenu utile.
  const last = await tx.historyLog.findFirst({ where: lastCancellationWhere(actor.companyId, input.worksiteId), orderBy: { createdAt: "desc" }, select: { createdAt: true, newValue: true } })
  const taskIds = readCancellation(last)?.followUpTaskIds ?? []
  if (taskIds.length > 0) await tx.task.deleteMany({ where: { id: { in: taskIds }, companyId: actor.companyId, status: { not: "DONE" } } })
  await tx.historyLog.create({
    data: {
      companyId: actor.companyId, worksiteId: input.worksiteId, actorId: actor.actorUserId,
      action: "STATUS_CHANGED", entityType: "Worksite", entityId: input.worksiteId,
      detail: "Chantier remis en route après annulation", oldValue: { status: "CANCELLED" }, newValue: { status: "PLANNED" },
    },
  })
  return { ok: true, data: { worksiteId: input.worksiteId } }
}

export const lastCancellationWhere = (companyId: string, worksiteId: string) => ({
  companyId, worksiteId, entityType: "Worksite", action: "STATUS_CHANGED" as const, newValue: { path: ["status"], equals: "CANCELLED" },
})

/** Motif, date et tâches de la dernière annulation, lus dans le journal. */
export function readCancellation(log: { createdAt: Date; newValue: unknown } | null): { date: Date; reason: string; followUpTaskIds: string[] } | null {
  const v = log?.newValue
  if (!log || !v || typeof v !== "object" || !("reason" in v) || typeof v.reason !== "string") return null
  const ids = "followUpTaskIds" in v && Array.isArray(v.followUpTaskIds) ? v.followUpTaskIds.filter((x): x is string => typeof x === "string") : []
  return { date: log.createdAt, reason: v.reason, followUpTaskIds: ids }
}
