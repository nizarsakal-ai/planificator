"use server"

import { prisma } from "@/lib/prisma"
import { auth } from "@/auth"
import { revalidatePath } from "next/cache"
import { sendInvitationEmail } from "@/lib/email"
import bcrypt from "bcryptjs"
import crypto from "crypto"
import { z } from "zod"
import { createCompanyWithAdmin, toSlug, uniqueSlug } from "@/lib/auth/company-signup"

// ─── Inscription publique ─────────────────────────────────────────────────────

const registerSchema = z.object({
  companyName: z.string().min(2, "Nom de l'entreprise requis (2 caractères min.)"),
  adminName:   z.string().min(2, "Votre nom est requis"),
  email:       z.string().email("Email invalide"),
  password:    z.string().min(8, "8 caractères minimum"),
})

export async function registerCompany(formData: FormData) {
  const raw = {
    companyName: (formData.get("companyName") as string)?.trim(),
    adminName:   (formData.get("adminName")   as string)?.trim(),
    email:       (formData.get("email")       as string)?.trim().toLowerCase(),
    password:    formData.get("password")     as string,
  }

  const parsed = registerSchema.safeParse(raw)
  if (!parsed.success) return { error: parsed.error.errors[0].message }
  // Lot 2a juridique : l'inscription engage l'entreprise ; sans acceptation des CGU, rien n'est créé.
  if (formData.get("acceptTerms") !== "on") {
    return { error: "Vous devez accepter les conditions générales d'utilisation pour créer votre espace." }
  }

  const existingUser = await prisma.user.findUnique({ where: { email: parsed.data.email } })
  if (existingUser) return { error: "Cet email est déjà utilisé." }

  const hashed = await bcrypt.hash(parsed.data.password, 12)
  await createCompanyWithAdmin(prisma, {
    companyName: parsed.data.companyName,
    adminName: parsed.data.adminName,
    email: parsed.data.email,
    passwordHash: hashed,
  })

  return { success: true }
}

// ─── Création entreprise par le Super Admin ───────────────────────────────────

const createCompanySchema = z.object({
  companyName: z.string().min(2, "Nom de l'entreprise requis"),
  adminEmail:  z.string().email("Email invalide").optional().or(z.literal("")),
})

export async function createCompanyAsAdmin(formData: FormData) {
  const session = await auth()
  if (!session?.user || session.user.role !== "SUPER_ADMIN") {
    return { error: "Non autorisé" }
  }

  const raw = {
    companyName: (formData.get("companyName") as string)?.trim(),
    adminEmail:  (formData.get("adminEmail")  as string)?.trim().toLowerCase() || "",
  }

  const parsed = createCompanySchema.safeParse(raw)
  if (!parsed.success) return { error: parsed.error.errors[0].message }

  const slug = await uniqueSlug(prisma, toSlug(parsed.data.companyName))

  const company = await prisma.$transaction(async (tx) => {
    const c = await tx.company.create({
      data: { name: parsed.data.companyName, slug },
    })
    await tx.companySettings.create({
      data: { companyId: c.id, defaultDailyHours: 8 },
    })
    return c
  })

  // Inviter le premier admin si email fourni
  if (parsed.data.adminEmail) {
    { // Existing identities also receive an invitation to the new company.
      const token   = crypto.randomBytes(32).toString("hex")
      const expires = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)

      await prisma.invitation.create({
        data: {
          email:       parsed.data.adminEmail,
          role:        "ADMIN",
          companyId:   company.id,
          invitedById: session.user.id,
          token,
          expiresAt:   expires,
          status:      "PENDING",
        },
      })

      if (process.env.RESEND_API_KEY) {
        sendInvitationEmail({
          to:            parsed.data.adminEmail,
          token,
          companyName:   company.name,
          invitedByName: "Planificator",
          role:          "ADMIN",
        }).catch(() => {})
      }
    }
  }

  revalidatePath("/super-admin/entreprises")
  return { success: true }
}
