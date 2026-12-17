import { PageBanner } from "@/components/layout/PageBanner"
import type { Metadata } from "next"
import { availableModuleKeys, moduleOptionsFor } from "@/lib/access/module-availability"
import { MODULE_TICKET_CARBURANT } from "@/lib/access/module-catalog"
import { baseRoleOf } from "@/lib/access/module-session"
import type { FuelTicketAccessData, FuelTicketState } from "@/components/employes/FuelTicketAccess"
import Link from "next/link"
import { auth } from "@/auth"
import { redirect } from "next/navigation"
import { prisma } from "@/lib/prisma"
import { Card, CardContent } from "@/components/ui/card"
import { Users } from "@/components/icons/icones"
import { NouvelEmployeDialog } from "@/components/employes/NouvelEmployeDialog"
import { InviterMembreDialog } from "@/components/invitations/InviterMembreDialog"
import { EmployesView } from "@/components/employes/EmployesView"
import { EmployeStats } from "@/components/employes/EmployeStats"
import { ResendAccessButton } from "@/components/employes/ResendAccessButton"
import { computeEmployeeStats, toEmployeeViewItems } from "@/lib/employes/employes-view"
import { isHrHoursEnabled } from "@/lib/hr-hours/hr-hours-feature-flag"
import { getHeadcountSeries } from "@/lib/hr-hours/headcount.service"
import { HeadcountChart } from "@/components/hr-hours/HeadcountChart"
import { parisToday } from "@/lib/equipment/equipment.core"
import { serverNow } from "@/lib/billing/clock"
import { resolveHrDocumentNavigation } from "@/lib/hr-documents/navigation"
import { countToSort, loadDossiers } from "@/lib/hr-documents/dossier.service"
import { dossierCounters } from "@/lib/hr-documents/dossier.core"
import { todayInParis } from "@/lib/hr-documents/dossier-today"
import { DossierCounters } from "@/components/employes/DossierCounters"
import type { DossierSummary } from "@/components/employes/DossierSummary"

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
  const fuelTicket = await loadFuelTicketAccess(companyId, baseRoleOf(session.user))
  const stats = computeEmployeeStats(employees)
  // Dossiers salariés : seulement pour les habilités « documents RH » (lecture), sur les fiches actives.
  const dossierView = (await resolveHrDocumentNavigation()).hrDocumentsManageNavVisible ? await (async () => {
    const actives = rows.filter((r) => r.active).map((r) => ({ id: r.id, jobTitle: r.jobTitle }))
    const [map, toSort] = await Promise.all([loadDossiers(prisma, companyId, actives, todayInParis()), countToSort(prisma, companyId)])
    const summaries: Record<string, DossierSummary> = {}
    for (const [id, d] of map) summaries[id] = { received: d.received, required: d.required, next: d.next && { label: d.next.label, daysLeft: d.next.daysLeft, status: d.next.status } }
    return { summaries, counters: dossierCounters(map.values()), toSort }
  })() : null
  // Heures RH, lot 9 : courbe des effectifs, réservée aux administrateurs (le chef d'équipe ne voit pas toute la société).
  const headcount = isHrHoursEnabled() && ["ADMIN", "SUPER_ADMIN"].includes(session.user.role) && rows.length > 0
    ? await getHeadcountSeries(prisma, companyId, parisToday(serverNow())) : null

  return (
    <div className="space-y-6">
      <PageBanner theme="employes" title="Employés" subtitle="Vos équipes, au service de vos chantiers" />

      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-end">
        <div className="flex flex-wrap items-center gap-2">
          <ResendAccessButton />
          <InviterMembreDialog
            canInviteAdmin={["ADMIN", "SUPER_ADMIN"].includes(session.user.baseRole ?? session.user.role)}
          />
          <NouvelEmployeDialog accessModules={session.user.role === "SUPER_ADMIN" ? moduleOptionsFor(session.user.companyId) : undefined} />
        </div>
      </div>

      {dossierView ? <DossierCounters counters={dossierView.counters} toSort={dossierView.toSort} /> : <EmployeStats stats={stats} />}

      {employees.length === 0 ? (
        <Card>
          <CardContent className="py-16 text-center">
            <Users className="h-10 w-10 text-slate-200 mx-auto mb-3" />
            <p className="text-slate-400 font-medium">Aucun employé pour le moment.</p>
            <p className="text-slate-400 text-sm mt-1">Cliquez sur &quot;Créer un employé&quot; pour commencer.</p>
          </CardContent>
        </Card>
      ) : (
        <EmployesView employees={employees} fuelTicket={fuelTicket} dossiers={dossierView?.summaries ?? null} />
      )}

      {/* Effectifs : en bas, c'est une lecture, pas une action. */}
      {headcount && <HeadcountChart points={headcount} />}
    </div>
  )
}

/**
 * Coche « Ticket carburant / péage » de chaque fiche, pour la liste : ADMIN / SUPER_ADMIN réel seulement (jamais une
 * session d'accès délégué) et module disponible. Lecture seule ; toute erreur ⇒ colonne masquée (repli fermé).
 */
async function loadFuelTicketAccess(companyId: string, baseRole: string | null): Promise<FuelTicketAccessData | null> {
  if (baseRole !== "ADMIN" && baseRole !== "SUPER_ADMIN") return null
  if (!availableModuleKeys(companyId).includes(MODULE_TICKET_CARBURANT)) return null
  try {
    const [profiles, grants, trucks] = await Promise.all([
      prisma.employee.findMany({ where: { companyId }, select: { id: true, role: true } }),
      prisma.employeeModuleGrant.findMany({ where: { companyId, moduleKey: MODULE_TICKET_CARBURANT }, select: { employeeId: true } }),
      prisma.truck.findMany({ where: { companyId, active: true, archivedAt: null, chauffeurId: { not: null } }, select: { chauffeurId: true } }),
    ])
    const granted = new Set(grants.map((g) => g.employeeId))
    const states: Record<string, FuelTicketState> = {}
    for (const p of profiles) {
      if (p.role === "ADMIN" || p.role === "SUPER_ADMIN") states[p.id] = "admin"
      else if (p.role === "EMPLOYEE" || p.role === "TEAM_LEADER") states[p.id] = granted.has(p.id) ? "on" : "off"
    }
    return { states, drivers: [...new Set(trucks.map((t) => t.chauffeurId).filter((id): id is string => !!id))] }
  } catch {
    return null
  }
}
