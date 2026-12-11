"use server"

import { revalidatePath } from "next/cache"
import { prisma } from "@/lib/prisma"
import { auth } from "@/auth"
import {
  parseCreateAbsenceFormData,
  parseCreateAbsenceInput,
  formDataString,
  toAbsencePersistenceData,
  halfDaysOf,
} from "@/lib/validations/absence"
import { sendAbsenceApprovedEmail, sendAbsenceRejectedEmail } from "@/lib/email"
import { openExtraAbsenceTypes } from "@/lib/hr-hours/leave.service"
import { isHrLeaveEnabled } from "@/lib/hr-hours/hr-leave-feature-flag"
import type { CreateAbsenceInput } from "@/lib/validations/absence"

/** Heures RH, lot 8 : les demi-journées ne sont enregistrées que si le lot des congés est allumé (sinon journées entières). */
const halfDays = (input: CreateAbsenceInput) => (isHrLeaveEnabled() ? halfDaysOf(input) : {})

/** Heures RH, lot 2 : RTT et repos compensateur ne sont acceptés que si la société a activé leur règle. */
async function typeRefuse(companyId: string, type: string): Promise<boolean> {
  if (type !== "RTT" && type !== "COMP_REST") return false
  return !(await openExtraAbsenceTypes(prisma, companyId)).includes(type)
}

const TYPE_LABELS: Record<string, string> = {
  VACATION: "Congé payé",
  SICK:     "Maladie",
  UNPAID:   "Congé sans solde",
  TRAINING: "Formation",
  OTHER:    "Autre",
  RTT:      "RTT",
  COMP_REST: "Repos compensateur",
}

async function requireAdmin() {
  const session = await auth()
  if (!session?.user) throw new Error("Non authentifié")
  if (!["ADMIN", "SUPER_ADMIN", "TEAM_LEADER"].includes(session.user.role)) throw new Error("Accès refusé")
  if (!session.user.companyId) throw new Error("Entreprise introuvable")
  return session.user
}

// ─── Créer une absence (admin) ────────────────────────────────────────────────

export async function createAbsence(formData: FormData) {
  const user = await requireAdmin()

  const parsed = parseCreateAbsenceFormData(formData)
  if (!parsed.success) return { error: parsed.error.errors[0].message }

  const employee = await prisma.employee.findFirst({
    where: { id: parsed.data.employeeId, companyId: user.companyId! },
  })
  if (!employee) return { error: "Employé introuvable." }
  if (await typeRefuse(user.companyId!, parsed.data.type)) return { error: "Type d'absence invalide" }

  const persistence = toAbsencePersistenceData(parsed.data)

  // Détection de conflits avec les affectations
  const conflicts = await prisma.employeeAssignment.count({
    where: {
      employeeId: persistence.employeeId,
      date: { gte: persistence.startDate, lte: persistence.endDate },
      assignment: { status: { in: ["CONFIRMED", "PENDING"] } },
    },
  })

  await prisma.absence.create({
    data: {
      employeeId:  persistence.employeeId,
      companyId:   user.companyId!,
      type:        persistence.type,
      startDate:   persistence.startDate,
      endDate:     persistence.endDate,
      reason:      persistence.reason,
      ...halfDays(parsed.data),
      status:      "PENDING",
      createdById: user.id,
    },
  })

  revalidatePath("/absences")
  return {
    success: true,
    warning: conflicts > 0
      ? `⚠ Cet employé a ${conflicts} affectation${conflicts > 1 ? "s" : ""} sur cette période.`
      : undefined,
  }
}

// ─── Demande d'absence par l'employé lui-même ─────────────────────────────────

export async function demanderAbsence(formData: FormData) {
  const session = await auth()
  if (!session?.user) return { error: "Non authentifié" }

  const employee = await prisma.employee.findFirst({
    where: { userId: session.user.id, companyId: session.user.companyId! },
  })
  if (!employee) return { error: "Profil employé introuvable." }

  const parsed = parseCreateAbsenceInput({
    employeeId: employee.id,
    type: formDataString(formData, "type"),
    startDate: formDataString(formData, "startDate"),
    endDate: formDataString(formData, "endDate"),
    reason: formDataString(formData, "reason"),
    startsAfternoon: formData.get("startsAfternoon") === "oui",
    endsAtNoon: formData.get("endsAtNoon") === "oui",
  })
  if (!parsed.success) return { error: parsed.error.errors[0].message }
  if (await typeRefuse(employee.companyId, parsed.data.type)) return { error: "Type d'absence invalide" }

  const persistence = toAbsencePersistenceData(parsed.data)

  await prisma.absence.create({
    data: {
      employeeId:  employee.id,
      companyId:   employee.companyId,
      type:        persistence.type,
      startDate:   persistence.startDate,
      endDate:     persistence.endDate,
      reason:      persistence.reason,
      ...halfDays(parsed.data),
      status:      "PENDING",
      createdById: session.user.id,
    },
  })

  revalidatePath("/mes-absences")
  return { success: true }
}

// ─── Approuver ou refuser (admin) ─────────────────────────────────────────────

export async function updateAbsenceStatus(
  absenceId: string,
  status: "APPROVED" | "REJECTED",
  refusalNote?: string
) {
  const user = await requireAdmin()

  if (status === "REJECTED" && !refusalNote?.trim()) {
    return { error: "Un motif de refus est requis." }
  }

  const absence = await prisma.absence.findFirst({
    where: { id: absenceId, companyId: user.companyId! },
    include: {
      employee: {
        select: {
          firstName: true,
          lastName:  true,
          user:      { select: { email: true } },
        },
      },
    },
  })
  if (!absence) return { error: "Absence introuvable." }

  await prisma.absence.update({
    where: { id: absenceId },
    data: {
      status,
      refusalNote:  status === "REJECTED" ? (refusalNote ?? null) : null,
      approvedById: status === "APPROVED" ? user.id : null,
    },
  })

  // Email à l'employé
  const empEmail = absence.employee.user?.email
  if (empEmail && process.env.RESEND_API_KEY) {
    const employeeName = `${absence.employee.firstName} ${absence.employee.lastName}`
    const typeLabel    = TYPE_LABELS[absence.type] ?? absence.type
    const fmt = (d: Date) =>
      new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "long", year: "numeric" }).format(d)

    if (status === "APPROVED") {
      sendAbsenceApprovedEmail({
        to: empEmail, employeeName, typeLabel,
        startDate: fmt(absence.startDate),
        endDate:   fmt(absence.endDate),
      }).catch(() => {})
    } else {
      sendAbsenceRejectedEmail({
        to: empEmail, employeeName, typeLabel,
        startDate:   fmt(absence.startDate),
        endDate:     fmt(absence.endDate),
        refusalNote: refusalNote ?? undefined,
      }).catch(() => {})
    }
  }

  revalidatePath("/absences")
  revalidatePath("/mes-absences")
  return { success: true }
}

// ─── Supprimer ────────────────────────────────────────────────────────────────

export async function deleteAbsence(absenceId: string) {
  const user = await requireAdmin()

  const absence = await prisma.absence.findFirst({
    where: { id: absenceId, companyId: user.companyId! },
  })
  if (!absence) return { error: "Absence introuvable." }

  await prisma.absence.delete({ where: { id: absenceId } })

  revalidatePath("/absences")
  revalidatePath("/mes-absences")
  return { success: true }
}
