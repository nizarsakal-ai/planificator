import { auth } from "@/auth"
import { prisma } from "@/lib/prisma"
import { isAccountingModuleEnabled } from "@/lib/accounting/accounting-feature-flag"
import { resolveCompanyAccess } from "@/lib/company-access"
import { resolveIntakeAccess, hasIntakeEmployeeGrant } from "./access.core"
import { MODULE_FACTURES_FOURNISSEURS } from "@/lib/access/module-catalog"
import { readEmployeeModuleGrants } from "@/lib/access/module-grants"
export function resolveSupplierIntakeAccess() {
  return resolveIntakeAccess({
    enabled: isAccountingModuleEnabled, auth,
    grants: () => process.env.SUPPLIER_INTAKE_GRANTS,
    employeeGrant: async (ctx, role) => {
      const raw = process.env.SUPPLIER_INTAKE_EMPLOYEE_IDS
      const profile = await prisma.employee.findFirst({ where: {
        userId: ctx.userId, companyId: ctx.companyId, active: true,
        role: role as "EMPLOYEE" | "TEAM_LEADER", company: { active: true }, user: { active: true },
      }, select: { id: true } })
      if (!profile) return false
      if (raw && hasIntakeEmployeeGrant(raw, profile.id)) return true
      // Accès délégués : coche « Factures fournisseurs » posée par le SUPER_ADMIN sur la fiche.
      return (await readEmployeeModuleGrants(prisma, profile.id, ctx.companyId, role)).includes(MODULE_FACTURES_FOURNISSEURS)
    },
    membershipActive: async (ctx, role) => {
      const user = await prisma.user.findUnique({ where: { id: ctx.userId }, select: {
        active: true, role: true, companyId: true, company: { select: { active: true } },
        employeeProfiles: { select: { companyId: true, active: true, role: true, company: { select: { active: true } } } },
      } })
      if (!user?.active) return false
      const access = resolveCompanyAccess(user, ctx.companyId)
      return access?.companyId === ctx.companyId && access.role === role
    },
  })
}
export async function requireSupplierIntake() {
  const ctx = await resolveSupplierIntakeAccess()
  if (!ctx) throw new Error("SUPPLIER_INTAKE_FORBIDDEN")
  return ctx
}
