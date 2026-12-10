"use server"
// Lot 21 : « Mes entreprises » — un administrateur crée une entreprise supplémentaire depuis son compte, puis y bascule.
import { redirect } from "next/navigation"
import { auth, unstable_update } from "@/auth"
import { prisma } from "@/lib/prisma"
import { MAX_COMPANIES_PER_ACCOUNT, createAdditionalCompany, planCompanyForm, splitPersonName } from "@/lib/auth/company-signup"

export async function createMyCompanyAction(_prev: { error?: string } | undefined, formData: FormData): Promise<{ error?: string } | undefined> {
  const session = await auth()
  if (!session?.user?.id) redirect("/login")
  if (session.user.role !== "ADMIN") return { error: "Seul un administrateur peut créer une autre entreprise." }
  const plan = planCompanyForm(formData.get("companyName"), formData.get("acceptTerms"))
  if (!plan.ok) return { error: plan.error }

  const account = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { email: true, name: true, active: true, companyId: true, employeeProfiles: { select: { companyId: true, firstName: true, lastName: true } } },
  })
  if (!account?.active) redirect("/login")
  const companies = new Set(account.employeeProfiles.map(p => p.companyId))
  if (account.companyId) companies.add(account.companyId)
  if (companies.size >= MAX_COMPANIES_PER_ACCOUNT) return { error: `Un compte peut appartenir à ${MAX_COMPANIES_PER_ACCOUNT} entreprises au plus.` }

  const current = account.employeeProfiles.find(p => p.companyId === session.user.companyId)
  const names = current ? { firstName: current.firstName, lastName: current.lastName } : splitPersonName(account.name, account.email)
  const { company } = await createAdditionalCompany(prisma, { userId: session.user.id, companyName: plan.companyName, ...names })
  await unstable_update({ user: { companyId: company.id } })
  redirect("/onboarding")
}
