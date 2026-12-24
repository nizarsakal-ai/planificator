"use server"

import { administrationRecipients } from "@/lib/notifications/notification-address"
import { revalidatePath } from "next/cache"
import { prisma } from "@/lib/prisma"
import { auth } from "@/auth"
import { addEmployeeToBlockCore } from "@/lib/actions/chantier-block.core"
import { createWorksiteCore } from "@/lib/actions/chantier-create.core"
import { assignTeamCore } from "@/lib/actions/assignment-team.core"
import { updateWorksiteWithPhotoRecipients } from "@/lib/actions/chantier-photo-recipients.core"
import { PHOTO_RECIPIENTS_FORBIDDEN, readPhotoRecipientsField } from "@/lib/chantiers/photo-recipients"
import { readManualCoordinates, resolveWorksiteCoordinates } from "@/lib/chantiers/worksite-coordinates"
import { ymdToUtc } from "@/lib/chantiers/assignment-range"
import { WORKSITE_HAS_INVOICES_MESSAGE, worksiteDeletionRefusal } from "@/lib/chantiers/worksite-deletion"
import { cancelWorksiteCore, restoreWorksiteCore } from "@/lib/chantiers/worksite-cancellation.core"
import { loadCancellationImpact, toPreview, type CancellationPreview } from "@/lib/chantiers/worksite-cancellation-impact"
import { CANCELLED_WORKSITE_MESSAGE } from "@/lib/chantiers/worksite-cancellation-policy"
import type { CoreResult, WriteActor } from "@/lib/actions/write-actor"
import {
  updateChantierSchema,
  extendChantierSchema,
  updateDateFieldToDb,
} from "@/lib/validations/chantier"
import { sendAssignmentCreatedEmail, sendAssignmentConfirmedEmail, sendAssignmentRefusedEmail } from "@/lib/email"

async function requireAdmin() {
  const session = await auth()
  if (!session?.user) throw new Error("Non authentifié")
  if (!["ADMIN", "SUPER_ADMIN", "TEAM_LEADER"].includes(session.user.role)) throw new Error("Accès refusé")
  if (!session.user.companyId) throw new Error("Entreprise introuvable")
  return session.user
}

// LOT-1W-1a : acteur d'écriture UI (SPEC §5.1) ; `agent` non renseigné dans ce sous-lot.
function writeActorOf(user: { id: string; companyId?: string | null }): WriteActor {
  return { companyId: user.companyId!, actorUserId: user.id }
}

// LOT-1W-1a : message UI porté par `details.message` (byte-identique à BASE_SHA).
function coreErrorMessage(result: Extract<CoreResult<unknown>, { ok: false }>): string {
  const message = result.details?.message
  if (typeof message !== "string") throw new Error(`[chantier.actions] message UI absent pour le code ${result.code}`)
  return message
}

// ─── Créer un chantier ───────────────────────────────────────────────────────

export async function createChantier(formData: FormData) {
  const result = await createChantierWithId(formData)
  return "error" in result ? result : { success: true }
}

export async function createChantierWithId(formData: FormData) {
  const user = await requireAdmin()

  const raw = {
    name:        formData.get("name")        as string,
    description: formData.get("description") as string,
    address:     formData.get("address")     as string,
    clientId:    formData.get("clientId")    as string,
    startDate:   formData.get("startDate")   as string,
    endDate:     formData.get("endDate")     as string,
    dailyHours:  formData.get("dailyHours")  as string,
  }

  // LOT-1W-1a : logique dans chantier-create.core.ts ; ports à l'identique de BASE_SHA.
  const result = await createWorksiteCore(raw, writeActorOf(user), {
    findClient: (args) => prisma.client.findFirst(args),
    createWorksite: (args) => prisma.worksite.create(args),
    geocode: async (address) => {
      // Géocodage de l'adresse via Nominatim (OpenStreetMap)
      const { defaultGeocodePort } = await import("@/lib/geo/geocode.port")
      return defaultGeocodePort.geocodeAddress(address)
    },
  })
  if (!result.ok) return { error: coreErrorMessage(result) }

  revalidatePath("/chantiers")
  return { success: true, worksiteId: result.data.worksiteId }
}

// ─── Modifier un chantier ────────────────────────────────────────────────────

export async function updateChantier(worksiteId: string, formData: FormData) {
  const user = await requireAdmin()

  // Destinataires des photos : champ réservé au SUPER_ADMIN. Fourni par un autre rôle, ou mal formé (répété, fichier,
  // JSON invalide, doublon, plus de 20…) ⇒ refus AVANT toute lecture ou écriture. Absent ⇒ configuration conservée.
  const photoRecipients = readPhotoRecipientsField(formData)
  if (photoRecipients.kind !== "absent" && user.role !== "SUPER_ADMIN") return { error: PHOTO_RECIPIENTS_FORBIDDEN }
  if (photoRecipients.kind === "invalid") return { error: photoRecipients.message }
  // Coordonnées manuelles (case cochée) : paire validée AVANT toute lecture ou écriture ; refus = valeurs conservées.
  const manualCoordinates = readManualCoordinates(formData)
  if (manualCoordinates.kind === "invalid") return { error: manualCoordinates.message }

  const raw = {
    name:        formData.get("name")        as string,
    description: formData.get("description") as string,
    address:     formData.get("address")     as string,
    clientId:    formData.get("clientId")    as string,
    startDate:   formData.get("startDate")   as string,
    endDate:     formData.get("endDate")     as string,
    dailyHours:  formData.get("dailyHours")  as string,
  }

  const parsed = updateChantierSchema.safeParse(raw)
  if (!parsed.success) return { error: parsed.error.errors[0].message }

  const worksite = await prisma.worksite.findFirst({
    where: { id: worksiteId, companyId: user.companyId! },
  })
  if (!worksite) return { error: "Chantier introuvable." }

  const client = await prisma.client.findFirst({
    where: { id: parsed.data.clientId, companyId: user.companyId! },
  })
  if (!client) return { error: "Client introuvable." }

  // Mode manuel : aucun géocodage. Sinon règle historique : géocodage seulement si l'adresse change.
  const { latitude, longitude } = await resolveWorksiteCoordinates({
    manual: manualCoordinates,
    current: { latitude: worksite.latitude, longitude: worksite.longitude },
    previousAddress: worksite.address,
    nextAddress: parsed.data.address,
    geocode: async (address) => {
      const { defaultGeocodePort } = await import("@/lib/geo/geocode.port")
      return defaultGeocodePort.geocodeAddress(address)
    },
  })

  const data = {
    name:        parsed.data.name,
    description: parsed.data.description || null,
    address:     parsed.data.address     || null,
    clientId:    parsed.data.clientId,
    startDate:   updateDateFieldToDb(parsed.data.startDate),
    endDate:     updateDateFieldToDb(parsed.data.endDate),
    dailyHours:  parsed.data.dailyHours,
    latitude,
    longitude,
  }

  if (photoRecipients.kind === "absent") {
    // Écriture historique inchangée : les destinataires ne sont jamais touchés quand le champ n'est pas fourni.
    await prisma.worksite.update({ where: { id: worksiteId }, data })
  } else {
    // Champs + liste + marqueur + audit dans UNE transaction, autorité SUPER_ADMIN relue sous verrous (aucun réseau dedans).
    const result = await updateWorksiteWithPhotoRecipients(prisma, {
      companyId: user.companyId!, actorUserId: user.id!, worksiteId, data, recipients: photoRecipients.recipients,
    })
    if (!result.ok) return { error: result.code === "FORBIDDEN" ? PHOTO_RECIPIENTS_FORBIDDEN : "Chantier introuvable." }
  }

  revalidatePath("/chantiers")
  revalidatePath(`/chantiers/${worksiteId}`)
  return { success: true }
}

// ─── Changer le statut ───────────────────────────────────────────────────────

export async function updateChantierStatus(
  worksiteId: string,
  status: "PLANNED" | "IN_PROGRESS" | "COMPLETED" | "ARCHIVED"
) {
  const user = await requireAdmin()

  const worksite = await prisma.worksite.findFirst({
    where: { id: worksiteId, companyId: user.companyId! },
  })
  if (!worksite) return { error: "Chantier introuvable." }
  if (worksite.status === "CANCELLED") return { error: CANCELLED_WORKSITE_MESSAGE }

  const data: Record<string, unknown> = { status }
  if (status === "COMPLETED") data.completedAt = new Date()
  if (status === "ARCHIVED")  data.archivedAt  = new Date()
  // Désarchivage : le chantier redevient « terminé » maintenant, donc une nouvelle marge complète avant l'archivage automatique.
  if (worksite.status === "ARCHIVED" && status !== "ARCHIVED") data.archivedAt = null

  await prisma.worksite.update({ where: { id: worksiteId }, data })

  revalidatePath("/chantiers")
  revalidatePath(`/chantiers/${worksiteId}`)
  return { success: true }
}

// ─── Annuler un chantier, ou le remettre en route (administrateurs seulement) ──

const todayInParis = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date())

function revalidateWorksiteJourney(worksiteId: string) {
  revalidatePath("/chantiers")
  revalidatePath(`/chantiers/${worksiteId}`)
  for (const path of ["/planning", "/vehicules", "/materiel", "/logements", "/taches"]) revalidatePath(path, "layout")
}

/** Ce qui suivra l'annulation, affiché avant de confirmer. Lecture seule. */
export async function previewChantierCancellation(worksiteId: string): Promise<{ error: string } | { preview: CancellationPreview }> {
  const user = await requireAdmin()
  if (user.role === "TEAM_LEADER" || typeof worksiteId !== "string") return { error: "Accès refusé." }
  const worksite = await prisma.worksite.findFirst({ where: { id: worksiteId, companyId: user.companyId! }, select: { id: true } })
  if (!worksite) return { error: "Chantier introuvable." }
  return { preview: toPreview(await loadCancellationImpact(prisma, { worksiteId: worksite.id, companyId: user.companyId!, todayYmd: todayInParis() })) }
}

export async function cancelChantier(worksiteId: string, reason: string) {
  const user = await requireAdmin()
  if (user.role === "TEAM_LEADER") return { error: "Seul un administrateur peut annuler un chantier." }
  if (typeof worksiteId !== "string" || typeof reason !== "string") return { error: "Informations manquantes." }

  const result = await prisma.$transaction((tx) => cancelWorksiteCore(tx, { worksiteId, reason, todayYmd: todayInParis() }, writeActorOf(user)), { timeout: 15_000 })
  if (!result.ok) return { error: coreErrorMessage(result) }

  revalidateWorksiteJourney(worksiteId)
  return { success: true, followUps: result.data.followUps }
}

export async function restoreChantier(worksiteId: string) {
  const user = await requireAdmin()
  if (user.role === "TEAM_LEADER") return { error: "Seul un administrateur peut remettre un chantier en route." }
  if (typeof worksiteId !== "string") return { error: "Informations manquantes." }

  const result = await prisma.$transaction((tx) => restoreWorksiteCore(tx, { worksiteId }, writeActorOf(user)))
  if (!result.ok) return { error: coreErrorMessage(result) }

  revalidateWorksiteJourney(worksiteId)
  return { success: true }
}

// ─── Prolonger un chantier ───────────────────────────────────────────────────

export async function prolongerChantier(worksiteId: string, formData: FormData) {
  const user = await requireAdmin()

  const raw = {
    newEndDate: formData.get("newEndDate") as string,
    reason:     formData.get("reason")     as string,
  }

  const parsed = extendChantierSchema.safeParse(raw)
  if (!parsed.success) return { error: parsed.error.errors[0].message }

  const worksite = await prisma.worksite.findFirst({
    where: { id: worksiteId, companyId: user.companyId! },
  })
  if (!worksite) return { error: "Chantier introuvable." }
  if (worksite.status === "CANCELLED") return { error: CANCELLED_WORKSITE_MESSAGE }

  if (!worksite.endDate) {
    return { error: "Impossible de prolonger : dates du chantier non définies." }
  }

  const newEndDate = new Date(parsed.data.newEndDate)
  if (newEndDate <= worksite.endDate) {
    return { error: "La nouvelle date doit être après la date de fin actuelle." }
  }

  await prisma.$transaction([
    // Enregistrer l'extension
    prisma.extension.create({
      data: {
        worksiteId,
        previousEndDate: worksite.endDate,
        newEndDate,
        reason:     parsed.data.reason || null,
        createdById: user.id,
      },
    }),
    // Mettre à jour le chantier
    prisma.worksite.update({
      where: { id: worksiteId },
      data: { endDate: newEndDate, status: "EXTENDED" },
    }),
  ])

  revalidatePath("/chantiers")
  revalidatePath(`/chantiers/${worksiteId}`)
  return { success: true }
}

// ─── Affecter une équipe à un chantier pour une plage de dates ───────────────

export async function affecterEquipe(formData: FormData) {
  const user = await requireAdmin()

  const worksiteId  = formData.get("worksiteId")  as string
  const teamId      = formData.get("teamId")      as string
  const dateFromStr = formData.get("dateFrom")    as string
  const dateToStr   = formData.get("dateTo")      as string

  // LOT-1W-1a : logique dans assignment-team.core.ts ; requêtes et transaction à l'identique de BASE_SHA.
  const result = await assignTeamCore(
    { worksiteId, teamId, dateFrom: dateFromStr, dateTo: dateToStr },
    writeActorOf(user),
    {
      findWorksite: (args) => prisma.worksite.findFirst(args),
      findTeam: (args) => prisma.team.findFirst(args),
      findTeamConflict: (args) => prisma.assignment.findFirst(args),
      findEmployeeConflicts: (args) => prisma.employeeAssignment.findMany(args),
      transaction: (fn) => prisma.$transaction(fn),
      sendAssignmentCreatedEmail,
    }
  )
  if (!result.ok) {
    if (result.code === "TRANSACTION_FAILED") {
      console.error("[affecterEquipe] transaction error:", result.details?.cause)
    }
    return { error: coreErrorMessage(result) }
  }

  revalidatePath("/chantiers")
  revalidatePath(`/chantiers/${worksiteId}`)
  revalidatePath("/planning")
  return { success: true, count: result.data.assignmentIds.length }
}

// ─── Décaler un chantier ────────────────────────────────────────────────────

export async function decalerChantier(worksiteId: string, formData: FormData) {
  const user = await requireAdmin()

  const delayedUntilStr = formData.get("delayedUntil") as string
  if (!delayedUntilStr) return { error: "Veuillez saisir une date de décalage." }

  const worksite = await prisma.worksite.findFirst({
    where: { id: worksiteId, companyId: user.companyId! },
  })
  if (!worksite) return { error: "Chantier introuvable." }
  if (worksite.status === "CANCELLED") return { error: CANCELLED_WORKSITE_MESSAGE }

  const delayedUntil = new Date(delayedUntilStr)
  if (delayedUntil <= new Date()) return { error: "La date de décalage doit être dans le futur." }

  await prisma.worksite.update({
    where: { id: worksiteId },
    data: { status: "DELAYED", delayedUntil },
  })

  revalidatePath("/chantiers")
  revalidatePath(`/chantiers/${worksiteId}`)
  return { success: true }
}

// ─── Confirmer ou refuser une affectation ────────────────────────────────────

export async function updateAssignmentStatus(
  assignmentId: string,
  status: "CONFIRMED" | "REFUSED",
  refusalReason?: string
) {
  const session = await auth()
  if (!session?.user) throw new Error("Non authentifié")

  if (status === "REFUSED" && !refusalReason?.trim()) {
    return { error: "La raison du refus est obligatoire." }
  }

  // Seuls un administrateur de l'entreprise ou le chef de l'équipe affectée peuvent changer l'affectation.
  const current = await prisma.assignment.findFirst({
    where: { id: assignmentId, worksite: { companyId: session.user.companyId ?? "" } },
    select: { status: true, team: { select: { leader: { select: { userId: true } } } } },
  })
  const isAdmin = ["ADMIN", "SUPER_ADMIN"].includes(session.user.role)
  if (!current || (!isAdmin && current.team.leader?.userId !== session.user.id)) return { error: "Affectation introuvable." }
  if (current.status === status) return { success: true }

  const assignment = await prisma.assignment.update({
    where: { id: assignmentId },
    data: { status, refusalReason: refusalReason || null },
    include: {
      worksite: { select: { id: true, name: true, companyId: true } },
      team:     { select: { name: true } },
      // date needed for email label
    },
  })

  // Notifier les admins de l'entreprise
  const admins = await prisma.user.findMany({
    where: { companyId: assignment.worksite.companyId, role: { in: ["ADMIN", "SUPER_ADMIN"] } },
    select: { id: true, email: true },
  })

  const isConfirmed = status === "CONFIRMED"
  const dateLabel   = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "2-digit", month: "long" }).format(assignment.date)

  if (admins.length > 0) {
    await prisma.notification.createMany({
      data: admins.map((admin) => ({
        userId:    admin.id,
        companyId: assignment.worksite.companyId,
        type:      isConfirmed ? ("ASSIGNMENT_CONFIRMED" as const) : ("ASSIGNMENT_REFUSED" as const),
        title:     isConfirmed
          ? `Affectation confirmée — ${assignment.worksite.name}`
          : `Affectation refusée — ${assignment.worksite.name}`,
        message: isConfirmed
          ? `L'équipe ${assignment.team.name} a confirmé l'affectation.`
          : `L'équipe ${assignment.team.name} a refusé l'affectation.${refusalReason ? ` Raison : ${refusalReason}` : ""}`,
        link: `/chantiers/${assignment.worksite.id}`,
      })),
    })

    // Emails aux admins
    for (const to of await administrationRecipients(prisma, assignment.worksite.companyId, admins.map((a) => a.email))) {
      if (isConfirmed) {
        sendAssignmentConfirmedEmail({
          to, teamName: assignment.team.name,
          worksiteName: assignment.worksite.name, dateLabel,
          worksiteId: assignment.worksite.id,
        }).catch(() => {})
      } else {
        sendAssignmentRefusedEmail({
          to, teamName: assignment.team.name,
          worksiteName: assignment.worksite.name, dateLabel,
          refusalReason, worksiteId: assignment.worksite.id,
        }).catch(() => {})
      }
    }
  }

  revalidatePath("/chantiers")
  revalidatePath("/planning")
  return { success: true }
}

// ─── Supprimer un chantier ───────────────────────────────────────────────────

export async function deleteChantier(worksiteId: string) {
  const user = await requireAdmin()

  const worksite = await prisma.worksite.findFirst({
    where: { id: worksiteId, companyId: user.companyId! },
    select: { id: true },
  })
  if (!worksite) return { error: "Chantier introuvable." }

  // Lot B (ADR-PLAN-003) : les factures sont des pièces conservées ; un chantier facturé ne se supprime pas.
  const invoiceCount = await prisma.invoice.count({ where: { worksiteId, companyId: user.companyId! } })
  if (invoiceCount > 0) {
    return { error: WORKSITE_HAS_INVOICES_MESSAGE }
  }

  try {
    await prisma.worksite.delete({ where: { id: worksiteId } })
  } catch (error) {
    // Pièce conservée rattachée au chantier (photo de camion, bon, réserve… ou facture créée entre le contrôle et
    // la suppression) : la contrainte Restrict refuse (P2003) ; le motif affiché est celui de la contrainte violée.
    const refusal = worksiteDeletionRefusal(error)
    if (refusal) return { error: refusal }
    throw error
  }

  revalidatePath("/chantiers")
  revalidatePath("/planning")
  return { success: true }
}

// ─── Supprimer une plage d'affectation d'une équipe ─────────────────────────

export async function deleteAssignmentBlock(
  worksiteId: string,
  teamId: string,
  startDate: string,
  endDate: string
) {
  const user = await requireAdmin()
  // Plage partielle possible depuis l'interface : jours civils valides et ordonnés, sinon aucune suppression.
  const from = ymdToUtc(startDate), to = ymdToUtc(endDate)
  if (from === null || to === null || from > to) return { error: "Plage de dates invalide." }

  const worksite = await prisma.worksite.findFirst({
    where: { id: worksiteId, companyId: user.companyId! },
    select: { id: true },
  })
  if (!worksite) return { error: "Chantier introuvable." }

  await prisma.assignment.deleteMany({
    where: {
      worksiteId,
      teamId,
      date: {
        gte: new Date(startDate),
        lte: new Date(endDate),
      },
    },
  })

  revalidatePath(`/chantiers/${worksiteId}`)
  revalidatePath("/planning")
  return { success: true }
}

export async function removeEmployeeFromAssignment(assignmentId: string, employeeId: string) {
  const session = await auth()
  if (!session?.user || !["ADMIN", "SUPER_ADMIN", "TEAM_LEADER"].includes(session.user.role)) {
    return { error: "Non autorisé" }
  }

  const assignment = await prisma.assignment.findFirst({
    where: { id: assignmentId, worksite: { companyId: session.user.companyId! } },
    select: { worksiteId: true },
  })
  if (!assignment) return { error: "Affectation introuvable" }

  await prisma.employeeAssignment.deleteMany({
    where: { assignmentId, employeeId },
  })

  revalidatePath(`/chantiers/${assignment.worksiteId}`)
  revalidatePath("/planning")
  return { success: true }
}

// ─── Retirer un employé de toutes les affectations d'un bloc ─────────────────

export async function removeEmployeeFromBlock(
  worksiteId: string,
  teamId: string,
  startDate: string,
  endDate: string,
  employeeId: string,
) {
  const session = await auth()
  if (!session?.user || !["ADMIN", "SUPER_ADMIN", "TEAM_LEADER"].includes(session.user.role)) {
    return { error: "Non autorisé" }
  }

  const isSuperAdmin = session.user.role === "SUPER_ADMIN"

  const worksite = await prisma.worksite.findFirst({
    where: {
      id: worksiteId,
      ...(isSuperAdmin ? {} : { companyId: session.user.companyId! }),
    },
    select: { id: true },
  })
  if (!worksite) return { error: "Chantier introuvable" }

  const assignments = await prisma.assignment.findMany({
    where: {
      worksiteId,
      teamId,
      date: { gte: new Date(startDate), lte: new Date(endDate) },
    },
    select: { id: true },
  })

  await prisma.employeeAssignment.deleteMany({
    where: { assignmentId: { in: assignments.map((a) => a.id) }, employeeId },
  })

  revalidatePath(`/chantiers/${worksiteId}`)
  revalidatePath("/planning")
  return { success: true }
}

export async function addEmployeeToBlock(
  worksiteId: string,
  teamId: string,
  startDate: string,
  endDate: string,
  employeeId: string,
) {
  // T2bis (F4) : logique et règles d'isolation dans chantier-block.core.ts.
  return addEmployeeToBlockCore(
    { worksiteId, teamId, startDate, endDate, employeeId },
    {
      auth,
      findWorksite: (where) => prisma.worksite.findFirst({ where, select: { id: true, companyId: true } }),
      findEmployee: (where) => prisma.employee.findFirst({ where, select: { id: true } }),
      findAssignments: (where) => prisma.assignment.findMany({ where, select: { id: true, date: true } }),
      createEmployeeAssignment: (data) => prisma.employeeAssignment.create({ data }),
      findTakenDates: async (employeeId, dates) =>
        (await prisma.employeeAssignment.findMany({ where: { employeeId, date: { in: dates } }, select: { date: true } })).map((r) => r.date),
      findConflicts: (where) =>
        prisma.employeeAssignment.findMany({
          where,
          select: {
            date: true,
            assignment: { select: { worksite: { select: { name: true } }, team: { select: { name: true } } } },
          },
          orderBy: { date: "asc" },
        }),
      revalidate: revalidatePath,
    }
  )
}
