import type { Metadata } from "next"
import { redirect } from "next/navigation"
import { auth } from "@/auth"
import { prisma } from "@/lib/prisma"
import { switchCompany } from "@/lib/actions/company-context.actions"
import { CreateCompanyForm } from "@/components/companies/CreateCompanyForm"
import { MAX_COMPANIES_PER_ACCOUNT } from "@/lib/auth/company-signup"
import { ROLE_LABELS } from "@/lib/navigation/nav-config"
import type { Role } from "@prisma/client"

export const metadata: Metadata = { title: "Mes entreprises" }

/** Lot 21 : les entreprises du compte (une fiche par entreprise), bascule, et création d'une autre par un administrateur. */
export default async function MesEntreprisesPage() {
  const session = await auth()
  if (!session?.user?.id) redirect("/login")
  if (session.user.role === "CLIENT" || session.user.role === "SUPER_ADMIN") redirect("/dashboard")
  const account = await prisma.user.findUnique({
    where: { id: session.user.id },
    include: { company: true, employeeProfiles: { where: { active: true, company: { active: true } }, include: { company: true } } },
  })
  if (!account) redirect("/login")
  const rows: { id: string; name: string; role: Role }[] = account.employeeProfiles.map(p => ({ id: p.companyId, name: p.company.name, role: p.role }))
  if (account.company?.active && !account.employeeProfiles.some(p => p.companyId === account.companyId)
    && !await prisma.employee.findFirst({ where: { userId: account.id, companyId: account.companyId! } })) {
    rows.push({ id: account.company.id, name: account.company.name, role: account.role })
  }
  rows.sort((a, b) => a.name.localeCompare(b.name, "fr"))
  const canCreate = session.user.role === "ADMIN" && rows.length < MAX_COMPANIES_PER_ACCOUNT

  return (
    <div className="mx-auto max-w-2xl space-y-8 p-4 sm:p-6">
      <header>
        <h1 className="text-2xl font-bold text-pf-ink">Mes entreprises</h1>
        <p className="mt-1 text-sm text-pf-muted">Un seul compte pour toutes vos entreprises : chacune garde ses salariés, ses chantiers et ses réglages.</p>
      </header>

      <section aria-labelledby="liste-entreprises">
        <h2 id="liste-entreprises" className="sr-only">Entreprises de mon compte</h2>
        <ul className="divide-y divide-pf-line rounded-lg border border-pf-line bg-pf-card">
          {rows.map(c => (
            <li key={c.id} className="flex items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <p className="truncate font-medium text-pf-ink">{c.name}</p>
                <p className="text-xs text-pf-muted">{ROLE_LABELS[c.role]}</p>
              </div>
              {c.id === session.user.companyId ? (
                <span className="shrink-0 rounded-full bg-pf-accent-soft px-2.5 py-1 text-xs font-semibold text-pf-accent-ink">Entreprise active</span>
              ) : (
                <form action={switchCompany}>
                  <input type="hidden" name="companyId" value={c.id} />
                  <button type="submit" className="shrink-0 rounded-md border border-pf-line px-3 py-1.5 text-sm hover:bg-pf-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pf-primary/60">
                    Ouvrir<span className="sr-only"> {c.name}</span>
                  </button>
                </form>
              )}
            </li>
          ))}
        </ul>
      </section>

      {session.user.role === "ADMIN" && (
        <section aria-labelledby="nouvelle-entreprise" className="rounded-lg border border-pf-line bg-pf-card p-4">
          <h2 id="nouvelle-entreprise" className="text-base font-semibold text-pf-ink">Créer une autre entreprise</h2>
          {canCreate ? (
            <>
              <p className="mb-4 mt-1 text-sm text-pf-muted">Vous en serez l&apos;administrateur. Votre entreprise actuelle ne change pas.</p>
              <CreateCompanyForm />
            </>
          ) : (
            <p className="mt-1 text-sm text-pf-muted">Un compte peut appartenir à {MAX_COMPANIES_PER_ACCOUNT} entreprises au plus.</p>
          )}
        </section>
      )}
    </div>
  )
}
