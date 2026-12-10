/**
 * Création d'une entreprise et de son premier administrateur, partagée par l'inscription par e-mail et (lot 20)
 * l'inscription avec Google. L'acceptation des CGU est tracée dans l'historique, dans la même transaction.
 */
import type { Prisma, PrismaClient } from "@prisma/client"
import { LEGAL_TERMS_VERSION } from "@/lib/legal/legal-documents"

/** Type d'entité de l'historique qui trace l'acceptation des CGU à l'inscription. */
export const TERMS_ACCEPTANCE_ENTITY = "TermsAcceptance"

export function toSlug(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
}

export async function uniqueSlug(db: PrismaClient | Prisma.TransactionClient, base: string): Promise<string> {
  let slug = base || "entreprise"
  let i = 1
  while (await db.company.findUnique({ where: { slug } })) slug = `${base || "entreprise"}-${i++}`
  return slug
}

export async function createCompanyWithAdmin(
  db: PrismaClient,
  input: { companyName: string; adminName: string; email: string; passwordHash: string; via?: "google" },
) {
  const slug = await uniqueSlug(db, toSlug(input.companyName))
  return db.$transaction(async tx => {
    const company = await tx.company.create({ data: { name: input.companyName, slug } })
    await tx.companySettings.create({ data: { companyId: company.id, defaultDailyHours: 8 } })
    const user = await tx.user.create({
      data: { email: input.email, name: input.adminName, password: input.passwordHash, role: "ADMIN", companyId: company.id },
    })
    // Preuve d'acceptation (version, date) dans l'historique existant : aucune migration de schéma.
    await tx.historyLog.create({
      data: {
        companyId: company.id,
        actorId: user.id,
        action: "CREATED",
        entityType: TERMS_ACCEPTANCE_ENTITY,
        entityId: user.id,
        detail: `Acceptation des CGU et de l'accord de sous-traitance (version ${LEGAL_TERMS_VERSION})${input.via === "google" ? ", inscription avec Google" : ""}`,
        newValue: { version: LEGAL_TERMS_VERSION, acceptedAt: new Date().toISOString(), ...(input.via ? { via: input.via } : {}) },
      },
    })
    return { company, user }
  })
}
