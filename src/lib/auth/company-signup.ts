/**
 * Création d'une entreprise et de son premier administrateur, partagée par l'inscription par e-mail et (lot 20)
 * l'inscription avec Google. L'acceptation des CGU est tracée dans l'historique, dans la même transaction.
 */
import type { Prisma, PrismaClient } from "@prisma/client"
import { LEGAL_TERMS_VERSION } from "@/lib/legal/legal-documents"

/** Type d'entité de l'historique qui trace l'acceptation des CGU à l'inscription. */
export const TERMS_ACCEPTANCE_ENTITY = "TermsAcceptance"

export const COMPANY_NAME_MAX = 120
/** Lot 21 : au-delà, la création d'une entreprise depuis un compte est refusée (protection contre les abus). */
export const MAX_COMPANIES_PER_ACCOUNT = 10
export const TERMS_REQUIRED_ERROR = "Vous devez accepter les conditions générales d'utilisation pour créer votre espace."

/** Nom d'entreprise nettoyé et CGU cochées (inscription Google, lot 20 ; entreprise supplémentaire, lot 21). */
export function planCompanyForm(companyName: unknown, acceptTerms: unknown):
  { ok: true; companyName: string } | { ok: false; error: string } {
  const name = typeof companyName === "string" ? companyName.replace(/\s+/g, " ").trim() : ""
  if (name.length < 2) return { ok: false, error: "Nom de l'entreprise requis (2 caractères min.)" }
  if (name.length > COMPANY_NAME_MAX) return { ok: false, error: `Nom de l'entreprise trop long (${COMPANY_NAME_MAX} caractères au plus).` }
  if (acceptTerms !== "on") return { ok: false, error: TERMS_REQUIRED_ERROR }
  return { ok: true, companyName: name }
}

/** Prénom et nom pour la fiche d'un compte (« Jean Pierre Dupont » → Jean / Pierre Dupont) ; repli sur l'e-mail. */
export function splitPersonName(name: string | null | undefined, email: string): { firstName: string; lastName: string } {
  const parts = (name ?? "").replace(/\s+/g, " ").trim().split(" ").filter(Boolean)
  if (parts.length >= 2 && !parts[0].includes("@")) return { firstName: parts[0], lastName: parts.slice(1).join(" ") }
  if (parts.length === 1 && !parts[0].includes("@")) return { firstName: parts[0], lastName: "-" }
  return { firstName: email.split("@")[0] || "Administrateur", lastName: "-" }
}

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

/**
 * Lot 21 : un compte existant crée une entreprise supplémentaire. Il en devient administrateur par une fiche dans la
 * nouvelle entreprise (un compte, une fiche par entreprise) ; son entreprise d'origine ne change pas. CGU tracées.
 */
export async function createAdditionalCompany(
  db: PrismaClient,
  input: { userId: string; companyName: string; firstName: string; lastName: string },
) {
  const slug = await uniqueSlug(db, toSlug(input.companyName))
  return db.$transaction(async tx => {
    const company = await tx.company.create({ data: { name: input.companyName, slug } })
    await tx.companySettings.create({ data: { companyId: company.id, defaultDailyHours: 8 } })
    const employee = await tx.employee.create({
      data: { userId: input.userId, companyId: company.id, role: "ADMIN", firstName: input.firstName, lastName: input.lastName },
    })
    await tx.historyLog.create({
      data: {
        companyId: company.id,
        actorId: input.userId,
        action: "CREATED",
        entityType: TERMS_ACCEPTANCE_ENTITY,
        entityId: input.userId,
        detail: `Acceptation des CGU et de l'accord de sous-traitance (version ${LEGAL_TERMS_VERSION}), entreprise créée depuis un compte existant`,
        newValue: { version: LEGAL_TERMS_VERSION, acceptedAt: new Date().toISOString(), via: "account" },
      },
    })
    return { company, employee }
  })
}

