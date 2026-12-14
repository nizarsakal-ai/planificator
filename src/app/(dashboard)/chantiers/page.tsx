import { PageBanner } from "@/components/layout/PageBanner"
import type { Metadata } from "next"
import { auth } from "@/auth"
import { redirect } from "next/navigation"
import { prisma } from "@/lib/prisma"
import { resolveWorksiteViewer, worksiteAccessWhere } from "@/lib/chantiers/worksite-access"
import { Card, CardContent } from "@/components/ui/card"
import { HardHat } from "@/components/icons/icones"
import { NouveauChantierDialog } from "@/components/chantiers/NouveauChantierDialog"
import { ChantiersView } from "@/components/chantiers/ChantiersView"
import { buildClientOptions, buildPersonnelIndex, matchesState, stateFilterFromParam } from "@/lib/chantiers/chantiers-view-filters"

export const metadata: Metadata = { title: "Chantiers" }

export default async function ChantiersPage({ searchParams }: { searchParams: Promise<{ etat?: string | string[] }> }) {
  const session = await auth()
  if (!session?.user) redirect("/login")

  const isAdmin      = ["ADMIN", "SUPER_ADMIN", "TEAM_LEADER"].includes(session.user.role)
  const isEmployee   = session.user.role === "EMPLOYEE"
  if (!isAdmin && !isEmployee) redirect("/dashboard")

  const companyId = session.user.companyId!

  // Même périmètre que la fiche chantier (src/lib/chantiers/worksite-access.ts) : un chantier listé s'ouvre toujours.
  // Chef d'équipe : chantiers de ses équipes et ceux où il est affecté ; salarié : ceux où il est affecté.
  const scope = worksiteAccessWhere(await resolveWorksiteViewer(prisma, session.user))
  if (!scope) redirect("/dashboard")
  const worksiteWhere = { companyId, ...scope }

  const [chantiers, clients, employeeAssignmentRows] = await Promise.all([
    prisma.worksite.findMany({
      where: worksiteWhere,
      include: {
        client: { select: { name: true } },
        _count: { select: { assignments: true } },
        assignments: {
          select: {
            teamId: true,
            team: {
              select: {
                id: true,
                name: true,
                color: true,
                leader: { select: { firstName: true, lastName: true, avatarUrl: true } },
              },
            },
          },
          orderBy: { date: "desc" },
          take: 30,
        },
      },
      orderBy: { startDate: "asc" },
    }),
    isAdmin
      ? prisma.client.findMany({
          where: { companyId, active: true },
          select: { id: true, name: true },
          orderBy: { name: "asc" },
        })
      : Promise.resolve([]),
    // Filtre « Personnel affecté » (admin uniquement) — double scope tenant : chantier ET employé.
    // Sélection étroite ; dédupliquée côté serveur avant envoi au client.
    isAdmin
      ? prisma.employeeAssignment.findMany({
          where: {
            employee: { companyId },
            assignment: { worksite: { companyId } },
          },
          select: {
            employeeId: true,
            employee: { select: { companyId: true, firstName: true, lastName: true } },
            assignment: { select: { worksiteId: true } },
          },
        })
      : Promise.resolve([]),
  ])

  const { employeeIdsByWorksite, personnelOptions } = buildPersonnelIndex(
    employeeAssignmentRows,
    companyId,
    new Set(chantiers.map((c) => c.id))
  )
  const chantiersForView = chantiers.map((c) => ({
    ...c,
    employeeIds: employeeIdsByWorksite.get(c.id) ?? [],
  }))
  const clientOptions = buildClientOptions(chantiers)

  // Mêmes catégories que les onglets : en cours = IN_PROGRESS + EXTENDED, planifiés = PLANNED + DELAYED.
  const enCours   = chantiers.filter((c) => matchesState(c, "active")).length
  const planifies = chantiers.filter((c) => matchesState(c, "planned")).length

  return (
    <div className="space-y-6">
      <PageBanner
        theme="chantiers"
        title={isAdmin ? "Chantiers" : "Mes chantiers"}
        subtitle={<>{enCours} en cours · {planifies} planifié{planifies > 1 ? "s" : ""}</>}
      />
      {isAdmin && !isEmployee && (
        <div className="flex items-center justify-end">
          <NouveauChantierDialog clients={clients} />
        </div>
      )}

      {chantiers.length === 0 ? (
        <Card>
          <CardContent className="py-16 text-center">
            <HardHat className="h-10 w-10 text-slate-200 mx-auto mb-3" />
            <p className="text-slate-400 font-medium">Aucun chantier pour le moment.</p>
            {isAdmin && (
              <p className="text-slate-400 text-sm mt-1">
                Cliquez sur &quot;Nouveau chantier&quot; pour commencer.
              </p>
            )}
          </CardContent>
        </Card>
      ) : (
        <ChantiersView
          initialState={stateFilterFromParam((await searchParams).etat)}
          chantiers={chantiersForView}
          clientOptions={clientOptions}
          personnelOptions={personnelOptions}
        />
      )}
    </div>
  )
}
