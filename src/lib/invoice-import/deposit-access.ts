/**
 * Dépôt délégué de factures clients (SPEC-INVOICE-IMPORT-001 §12) : habilitation COMPLÉMENTAIRE, jamais un rôle de facturation.
 * Même règle que le dépôt de factures fournisseurs (`resolveIntakeAccess`, réutilisée sans modification) : compte EMPLOYEE ou
 * TEAM_LEADER, fiche employé explicitement listée dans INVOICE_IMPORT_DEPOSIT_EMPLOYEE_IDS (liste JSON d'identifiants de fiches),
 * compte, fiche et société actifs, société active de session. Variable absente ou invalide ⇒ accès refusé.
 * Le dépôt ne donne ni la validation de l'import, ni la lecture des factures, ni celle des dépôts d'autrui.
 */
import { notFound } from "next/navigation"
import type { PrismaClient } from "@prisma/client"
import { auth } from "@/auth"
import { prisma } from "@/lib/prisma"
import { isBillingCompleteEnabled } from "@/lib/billing/billing-feature-flag"
import { resolveCompanyAccess } from "@/lib/company-access"
import { hasIntakeEmployeeGrant, resolveIntakeAccess, type IntakeSession } from "@/lib/supplier-intake/access.core"
import { isInvoiceImportEnabled } from "./invoice-import-feature-flag"

export const INVOICE_DEPOSIT_GRANTS_NAME = "INVOICE_IMPORT_DEPOSIT_EMPLOYEE_IDS"
export interface DepositContext { userId: string; companyId: string }
type Env = Readonly<Record<string, string | undefined>>
type Db = Pick<PrismaClient, "employee" | "user">

/** Résolution injectable (tests) : drapeaux → session → rôle → fiche habilitée → appartenance active. */
export function resolveInvoiceDepositAccessWith(db: Db, env: Env, session: () => Promise<IntakeSession>): Promise<DepositContext | null> {
  const raw = env[INVOICE_DEPOSIT_GRANTS_NAME]
  if (!raw) return Promise.resolve(null)
  return resolveIntakeAccess({
    enabled: () => isInvoiceImportEnabled(env) && isBillingCompleteEnabled(env),
    auth: session,
    grants: () => undefined,
    employeeGrant: async (ctx, role) => {
      const profile = await db.employee.findFirst({
        where: { userId: ctx.userId, companyId: ctx.companyId, active: true, role: role as "EMPLOYEE" | "TEAM_LEADER", company: { active: true }, user: { active: true } },
        select: { id: true },
      })
      return !!profile && hasIntakeEmployeeGrant(raw, profile.id)
    },
    membershipActive: async (ctx, role) => {
      const user = await db.user.findUnique({ where: { id: ctx.userId }, select: {
        active: true, role: true, companyId: true, company: { select: { active: true } },
        employeeProfiles: { select: { companyId: true, active: true, role: true, company: { select: { active: true } } } },
      } })
      if (!user?.active) return false
      const access = resolveCompanyAccess(user, ctx.companyId)
      return access?.companyId === ctx.companyId && access.role === role
    },
  })
}

export function resolveInvoiceDepositAccess(): Promise<DepositContext | null> {
  return resolveInvoiceDepositAccessWith(prisma, process.env, auth)
}
/** Server Actions et routes : lève si refus (message générique côté appelant). */
export async function requireInvoiceDeposit(): Promise<DepositContext> {
  const ctx = await resolveInvoiceDepositAccess()
  if (!ctx) throw new Error("INVOICE_DEPOSIT_FORBIDDEN")
  return ctx
}
/** Pages : 404 si non habilité (la fonctionnalité n'existe pas pour ce compte). */
export async function requireInvoiceDepositPage(): Promise<DepositContext> {
  const ctx = await resolveInvoiceDepositAccess()
  if (!ctx) notFound()
  return ctx
}
