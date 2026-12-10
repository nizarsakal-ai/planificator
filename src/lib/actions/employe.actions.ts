"use server"

import { attachEmployee } from "@/lib/actions/employee-membership.core"
import { revalidatePath } from "next/cache"
import bcrypt from "bcryptjs"
import { v2 as cloudinary } from "cloudinary"
import { prisma } from "@/lib/prisma"
import { auth } from "@/auth"
import { createEmployeSchema, updateEmployeSchema } from "@/lib/validations/employe"
import { sendWelcomeEmail } from "@/lib/email"
import crypto from "crypto"
import { deleteEmployeImpl } from "@/lib/actions/employe-delete.core"
import { resendAccessForEmployee } from "@/lib/actions/employe-access.core"
import { inviterMembre } from "@/lib/actions/invitation.actions"
import { replaceEmployeeModuleGrants } from "@/lib/access/module-grants"
import { parseModuleKeysField } from "@/lib/access/module-catalog"
import { getFileStorageProvider } from "@/lib/storage/object-storage"
import { deleteLegacyFileByUrl, storeLegacyFile } from "@/lib/storage/legacy-files"
import { cropAvatar } from "@/lib/storage/avatar-image"

// ─── Utilitaire : récupère la session et vérifie le rôle ────────────────────

async function requireAdmin() {
  const session = await auth()
  if (!session?.user) throw new Error("Non authentifié")
  if (!["ADMIN", "SUPER_ADMIN", "TEAM_LEADER"].includes(session.user.role)) {
    throw new Error("Accès refusé")
  }
  if (!session.user.companyId) throw new Error("Entreprise introuvable")
  return session.user
}

// ─── Créer un employé ────────────────────────────────────────────────────────

export async function createEmploye(formData: FormData) {
  const user = await requireAdmin()

  const raw = {
    firstName: formData.get("firstName") as string,
    lastName: formData.get("lastName") as string,
    email: formData.get("email") as string,
    jobTitle: formData.get("jobTitle") as string,
    phone: formData.get("phone") as string,
    password: formData.get("password") as string,
  }

  const parsed = createEmployeSchema.safeParse(raw)
  if (!parsed.success) {
    return { error: parsed.error.errors[0].message }
  }

  const { firstName, lastName, email, jobTitle, phone, password } = parsed.data

  try {
    await prisma.$transaction(async (tx) => {
      await attachEmployee(tx, { companyId: user.companyId!, firstName, lastName, email, jobTitle, phone, password },
        password => bcrypt.hash(password, 12))
      // Accès délégués : coches posées dès la création, SUPER_ADMIN uniquement (toute autre session : champ ignoré).
      if (user.role === "SUPER_ADMIN" && formData.has("moduleGrants")) {
        const created = await tx.employee.findFirst({
          where: { companyId: user.companyId!, user: { email: { equals: email.trim(), mode: "insensitive" } } },
          select: { id: true, role: true },
        })
        if (created) {
          await replaceEmployeeModuleGrants(tx, {
            employeeId: created.id, companyId: user.companyId!, role: created.role,
            keys: parseModuleKeysField(formData.get("moduleGrants")), grantedById: user.id!,
          })
        }
      }
    })
  } catch (error) {
    if (error instanceof Error && !('code' in error)) return { error: error.message }
    return { error: "Impossible de rattacher cet employé. Actualisez la liste et réessayez." }
  }

  revalidatePath("/employes")
  return { success: true }
}

// ─── Modifier un employé ─────────────────────────────────────────────────────

export async function updateEmploye(employeeId: string, formData: FormData) {
  const user = await requireAdmin()

  const raw = {
    firstName: formData.get("firstName") as string,
    lastName: formData.get("lastName") as string,
    email: formData.get("email") as string,
    jobTitle: formData.get("jobTitle") as string,
    phone: formData.get("phone") as string,
    hiredAt: formData.get("hiredAt") as string,
  }

  const parsed = updateEmployeSchema.safeParse(raw)
  if (!parsed.success) {
    return { error: parsed.error.errors[0].message }
  }

  // Vérifier que l'employé appartient bien à cette entreprise
  const employee = await prisma.employee.findFirst({
    where: { id: employeeId, companyId: user.companyId! },
  })
  if (!employee) return { error: "Employé introuvable." }

  const account = await prisma.user.findUnique({ where: { id: employee.userId }, select: { email: true } })
  if (account?.email !== parsed.data.email && await prisma.employee.count({ where: { userId: employee.userId } }) > 1) {
    return { error: "Ce compte est partagé entre plusieurs entreprises. Modifiez son email depuis le profil du titulaire." }
  }

  // Vérifier que le nouvel email n'est pas déjà utilisé par un autre compte
  const existingUser = await prisma.user.findFirst({
    where: { email: parsed.data.email, id: { not: employee.userId } },
  })
  if (existingUser) return { error: "Cet email est déjà utilisé par un autre compte." }

  await prisma.$transaction([
    prisma.employee.update({
      where: { id: employeeId },
      data: {
        firstName: parsed.data.firstName,
        lastName:  parsed.data.lastName,
        jobTitle:  parsed.data.jobTitle || null,
        phone:     parsed.data.phone    || null,
        hiredAt:   parsed.data.hiredAt  ? new Date(parsed.data.hiredAt) : null,
      },
    }),
    prisma.user.update({
      where: { id: employee.userId },
      data: { email: parsed.data.email },
    }),
  ])

  revalidatePath("/employes")
  revalidatePath(`/employes/${employeeId}`)
  return { success: true }
}

// ─── Mettre à jour l'avatar ───────────────────────────────────────────────────

export async function updateEmployeAvatar(employeeId: string, formData: FormData) {
  const user = await requireAdmin()

  const file = formData.get("file") as File | null
  if (!file || file.size === 0) return { error: "Aucun fichier sélectionné." }

  const employee = await prisma.employee.findFirst({
    where: { id: employeeId, companyId: user.companyId! },
  })
  if (!employee) return { error: "Employé introuvable." }

  const arrayBuffer = await file.arrayBuffer()
  const buffer      = Buffer.from(arrayBuffer)

  let avatarUrl: string
  if (getFileStorageProvider() === "ovh") {
    // OVH (conteneur privé) : recadrage carré 300×300 fait ici (Cloudinary le faisait à l'envoi).
    let cropped: Buffer
    try {
      cropped = await cropAvatar(buffer)
    } catch {
      return { error: "Image illisible. Choisissez une photo JPEG, PNG ou WebP." }
    }
    avatarUrl = (await storeLegacyFile({
      companyId:   user.companyId!,
      kind:        "avatars",
      bytes:       cropped,
      contentType: "image/jpeg",
      extension:   "jpg",
    })).url
  } else {
    const result = await new Promise<{ secure_url: string }>((resolve, reject) => {
      cloudinary.uploader.upload_stream(
        {
          folder:          `planificator/${user.companyId}/avatars`,
          resource_type:   "image",
          transformation:  [{ width: 300, height: 300, crop: "fill", gravity: "face" }],
          public_id:       `employee-${employeeId}`,
          overwrite:       true,
        },
        (err, res) => {
          if (err || !res) return reject(err)
          resolve(res)
        }
      ).end(buffer)
    })
    avatarUrl = result.secure_url
  }

  await prisma.employee.update({
    where: { id: employeeId },
    data:  { avatarUrl },
  })

  // Ancienne photo OVH plus référencée : supprimée (sans effet pour une adresse Cloudinary).
  if (employee.avatarUrl && employee.avatarUrl !== avatarUrl) {
    await deleteLegacyFileByUrl(employee.avatarUrl).catch(() => undefined)
  }

  revalidatePath("/employes")
  revalidatePath(`/employes/${employeeId}`)
  return { success: true, avatarUrl }
}

// ─── Renvoyer les emails d'accès à tous les employés actifs ─────────────────

export async function resendAccessEmails() {
  const adminUser = await requireAdmin()

  const company = await prisma.company.findUnique({
    where: { id: adminUser.companyId! },
    select: { name: true },
  })

  const employees = await prisma.employee.findMany({
    where: { companyId: adminUser.companyId!, active: true },
    include: { user: { select: { id: true, email: true } } },
  })

  if (employees.length === 0) return { success: true, sent: 0 }

  let sent = 0
  const errors: string[] = []

  for (const emp of employees) {
    try {
      // Supprimer les anciens tokens de réinitialisation non utilisés
      await prisma.passwordReset.deleteMany({
        where: { userId: emp.user.id, usedAt: null },
      })

      const token = crypto.randomBytes(32).toString("hex")
      const expiresAt = new Date(Date.now() + 72 * 60 * 60 * 1000) // 72h

      await prisma.passwordReset.create({
        data: { userId: emp.user.id, token, expiresAt },
      })

      await sendWelcomeEmail({
        to: emp.user.email,
        token,
        employeeName: emp.firstName,
        companyName: company?.name ?? "votre entreprise",
      })

      sent++
    } catch (e) {
      errors.push(emp.user.email)
      console.error(`Erreur envoi accès à ${emp.user.email}:`, e)
    }
  }

  if (errors.length > 0) {
    return { success: false, sent, errors }
  }

  return { success: true, sent }
}

// ─── Renvoyer l'email d'accès à un seul employé (fiche employé) ─────────────

export async function resendEmployeeAccessEmail(employeeId: string) {
  const adminUser = await requireAdmin()
  try {
    return await resendAccessForEmployee({
      findEmployee: (id, companyId) => prisma.employee.findFirst({
        where: { id, companyId },
        select: { id: true, firstName: true, active: true, role: true, user: { select: { id: true, email: true, active: true } } },
      }),
      companyName: async (companyId) => (await prisma.company.findUnique({ where: { id: companyId }, select: { name: true } }))?.name ?? null,
      replaceResetToken: async (userId, token, expiresAt) => {
        await prisma.$transaction([
          prisma.passwordReset.deleteMany({ where: { userId, usedAt: null } }),
          prisma.passwordReset.create({ data: { userId, token, expiresAt } }),
        ])
      },
      sendWelcomeEmail,
      newToken: () => crypto.randomBytes(32).toString("hex"),
      now: () => new Date(),
      activateUser: async (userId, companyId) =>
        (await prisma.user.updateMany({ where: { id: userId, companyId, active: false }, data: { active: true } })).count === 1,
      sendInvitation: async (email, role) => {
        const form = new FormData()
        form.set("email", email)
        form.set("role", role)
        return inviterMembre(form)
      },
    }, adminUser.companyId!, employeeId)
  } catch (e) {
    console.error("[employes] RESEND_ACCESS_FAILED", { employeeId, error: e instanceof Error ? e.name : "unknown" })
    return { success: false as const, error: "L'e-mail d'accès n'a pas pu être envoyé. Réessayez." }
  }
}

// ─── Désactiver un employé ───────────────────────────────────────────────────

export async function toggleEmployeActive(employeeId: string, active: boolean) {
  const user = await requireAdmin()

  const employee = await prisma.employee.findFirst({
    where: { id: employeeId, companyId: user.companyId! },
  })
  if (!employee) return { error: "Employé introuvable." }

  await prisma.employee.update({ where: { id: employeeId }, data: { active } })

  revalidatePath("/employes")
  return { success: true }
}

export async function deleteEmploye(employeeId: string) {
  return deleteEmployeImpl(employeeId, {
    requireSession: requireAdmin,
    hasProtectedHrDocuments: async ({employeeId:id,companyId}) => process.env.HR_DOCUMENTS_ENABLED === "true" &&
      await prisma.hrDocument.count({where:{employeeId:id,companyId}}) > 0,
    findEmployee: (where) =>
      prisma.employee.findFirst({
        where,
        select: { id: true, userId: true },
      }),
    hasVehicleHistory: async ({ employeeId: id, companyId }) => {
      const [history, current] = await Promise.all([
        prisma.truckAssignment.count({ where: { chauffeurId: id, companyId } }),
        prisma.truck.count({ where: { chauffeurId: id, companyId } }),
      ])
      return history + current > 0
    },
    deleteEmployeeRecords: (id) =>
      prisma.$transaction(async tx => {
        const member = await tx.employee.findUnique({ where: { id }, select: { userId: true, companyId: true } })
        await tx.employeeAssignment.deleteMany({ where: { employeeId: id } })
        await tx.employee.delete({ where: { id } })
        if (member) {
          // Removing the primary employee membership must not restore legacy primary access.
          await tx.user.updateMany({ where: { id: member.userId, companyId: member.companyId, role: { not: "SUPER_ADMIN" } },
            data: { companyId: null, role: "EMPLOYEE" } })
        }
      }),
    // Keep the login identity: another membership or primary admin access can still exist.
    deleteUser: async (_id) => undefined,
    revalidate: () => revalidatePath("/employes"),
  })
}
