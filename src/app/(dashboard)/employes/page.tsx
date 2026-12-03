import type { Metadata } from "next"
import { moduleOptionsFor } from "@/lib/access/module-availability"
import Image from "next/image"
import Link from "next/link"
import { auth } from "@/auth"
import { redirect } from "next/navigation"
import { prisma } from "@/lib/prisma"
import { Card, CardContent } from "@/components/ui/card"
import { Users } from "lucide-react"
import { NouvelEmployeDialog } from "@/components/employes/NouvelEmployeDialog"
import { InviterMembreDialog } from "@/components/invitations/InviterMembreDialog"
import { EmployesView } from "@/components/employes/EmployesView"
import { EmployeStats } from "@/components/employes/EmployeStats"
import { ResendAccessButton } from "@/components/employes/ResendAccessButton"
import { computeEmployeeStats, toEmployeeViewItems } from "@/lib/employes/employes-view"

export const metadata: Metadata = { title: "Employés" }

export default async function EmployesPage() {
  const session = await auth()
  if (!session?.user) redirect("/login")
  // Rôle non habilité : refus rendu sur place, sans redirection, avant toute lecture de la liste des employés.
  if (!["ADMIN", "SUPER_ADMIN", "TEAM_LEADER"].includes(session.user.role)) {
    return (
      <div role="alert" className="rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-800">
        <p>Cette page est réservée aux responsables.</p>
        <Link href="/dashboard" className="mt-2 inline-block text-blue-700 underline">Retour au tableau de bord</Link>
      </div>
    )
  }

  const companyId = session.user.companyId!

  const rows = await prisma.employee.findMany({
    where: { companyId },
    select: {
      id: true,
      companyId: true,
      firstName: true,
      lastName: true,
      jobTitle: true,
      phone: true,
      avatarUrl: true,
      active: true,
      user: { select: { role: true } },
      teamMemberships: {
        where: { leftAt: null, team: { companyId } },
        select: { team: { select: { id: true, name: true, color: true, companyId: true } } },
      },
      ledTeams: {
        where: { active: true, companyId },
        select: { id: true, name: true, color: true, companyId: true },
      },
    },
    orderBy: { firstName: "asc" },
  })

  const employees = toEmployeeViewItems(rows, companyId)
  const stats = computeEmployeeStats(employees)

  return (
    <div className="space-y-6">
      {/* Bandeau — image décorative ; le texte reste du vrai HTML */}
      <section className="relative isolate h-28 overflow-hidden rounded-xl bg-pf-primary sm:h-32 lg:h-36">
        <div aria-hidden="true" className="absolute inset-0 -z-10">
          <Image
            src="/images/employees/employees-hero.jpg"
            alt=""
            fill
            priority
            sizes="(min-width: 768px) calc(100vw - 16rem), 100vw"
            className="object-cover object-[78%_35%]"
          />
          <div className="absolute inset-0 bg-gradient-to-r from-pf-primary/95 via-pf-primary/75 to-pf-primary/10 sm:via-pf-primary/60 sm:to-transparent" />
        </div>
        <div className="flex h-full max-w-xl flex-col justify-center px-5 sm:px-8">
          <h1 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">Employés</h1>
          <p className="mt-1 text-sm text-white/85">
            Vos équipes, au service de vos chantiers
          </p>
        </div>
      </section>

      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-end">
        <div className="flex flex-wrap items-center gap-2">
          <ResendAccessButton />
          <InviterMembreDialog
            canInviteAdmin={["ADMIN", "SUPER_ADMIN"].includes(session.user.baseRole ?? session.user.role)}
          />
          <NouvelEmployeDialog accessModules={session.user.role === "SUPER_ADMIN" ? moduleOptionsFor(session.user.companyId) : undefined} />
        </div>
      </div>

      <EmployeStats stats={stats} />

      {employees.length === 0 ? (
        <Card>
          <CardContent className="py-16 text-center">
            <Users className="h-10 w-10 text-slate-200 mx-auto mb-3" />
            <p className="text-slate-400 font-medium">Aucun employé pour le moment.</p>
            <p className="text-slate-400 text-sm mt-1">Cliquez sur &quot;Créer un employé&quot; pour commencer.</p>
          </CardContent>
        </Card>
      ) : (
        <EmployesView employees={employees} />
      )}
    </div>
  )
}
