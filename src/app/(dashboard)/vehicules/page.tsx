import { Suspense } from "react"
import type { Metadata } from "next"
import { auth } from "@/auth"
import { redirect } from "next/navigation"
import { prisma } from "@/lib/prisma"
import { PageBanner } from "@/components/layout/PageBanner"
import { FleetOverview, FleetPeriodNav } from "@/components/vehicules/FleetOverview"
import { VehiclesTabs } from "@/components/vehicules/VehiclesTabs"
import { VehiculesView } from "@/components/vehicules/VehiculesView"
import { resolveVehiclesAccess, VEHICLE_HISTORY_LIMIT, limitHistory } from "@/lib/vehicules/vehicules-view"
import { maintenanceSummary } from "@/lib/vehicules/maintenance-domain"
import { isVehiclesV3Enabled } from "@/lib/vehicules/v3/v3-feature-flag"
import { isPlannedMileageEnabled, parisDay } from "@/lib/vehicules/planned-mileage-domain"
import { fleetPeriod } from "@/lib/vehicules/fleet-trips-domain"
import { readFleetOverview } from "@/lib/vehicules/fleet-overview-service"

export const metadata: Metadata = { title: "Véhicules" }

async function FleetOverviewSection({ companyId, from, to }: { companyId: string; from: string; to: string }) {
  const data = await readFleetOverview({ companyId, from, to }, { db: prisma }).catch((error) => {
    console.error("[vehicules] suivi", error instanceof Error ? error.name : "Error")
    return null
  })
  if (!data) return <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">Le suivi n&apos;a pas pu être calculé. Rechargez la page dans un instant.</p>
  return <FleetOverview data={data} />
}

export default async function VehiculesPage({ searchParams }: { searchParams: Promise<{ vue?: string | string[]; periode?: string | string[] }> }) {
  const session = await auth()
  const access = resolveVehiclesAccess(session)
  if (access.kind === "redirect") redirect(access.to)
  const { companyId } = access
  const query = await searchParams

  // Vue par défaut : le suivi automatique. La gestion des camions (équipe, chauffeur, vidange) reste à un clic.
  if (isVehiclesV3Enabled() && query.vue !== "camions") {
    const count = await prisma.truck.count({ where: { companyId, active: true } })
    if (count > 0) {
      const period = fleetPeriod(query.periode, parisDay(new Date()))
      return (
        <div className="space-y-6">
          <PageBanner theme="vehicules" title="Véhicules" subtitle="Kilomètres et prix calculés tout seuls, d'après le planning et les tickets." />
          <VehiclesTabs active="suivi" />
          <FleetPeriodNav active={period.key} />
          <Suspense key={period.key} fallback={<p role="status" className="py-10 text-center text-sm text-slate-500">Calcul des trajets…</p>}>
            <FleetOverviewSection companyId={companyId} from={period.from} to={period.to} />
          </Suspense>
        </div>
      )
    }
  }

  const [trucks, teams, employees] = await Promise.all([
    prisma.truck.findMany({
      where: { companyId },
      include: {
        maintenancePlan: { select: { intervalKm: true, intervalMonths: true } },
        maintenanceEntries: {
          where: { kind: "OIL_CHANGE", corrections: { none: {} } },
          orderBy: [{ occurredAt: "desc" }, { mileage: "desc" }, { recordedAt: "desc" }, { id: "desc" }],
          take: 1,
          select: { kind: true, occurredAt: true, mileage: true, recordedAt: true },
        },
        team: { select: { id: true, name: true, color: true } },
        chauffeur: { select: { id: true, firstName: true, lastName: true } },
        assignments: {
          orderBy: { startedAt: "desc" },
          // LIMIT + 1 : la période en trop prouve qu'il en existe de plus anciennes (indication de troncature fiable).
          take: VEHICLE_HISTORY_LIMIT + 1,
          include: {
            chauffeur: { select: { firstName: true, lastName: true } },
            team: { select: { name: true } },
          },
        },
      },
      orderBy: { matricule: "asc" },
    }),
    prisma.team.findMany({
      where: { companyId, active: true },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    prisma.employee.findMany({
      where: { companyId, active: true },
      select: { id: true, firstName: true, lastName: true },
      orderBy: { firstName: "asc" },
    }),
  ])

  return (
    <VehiculesView
      canManageV2={session?.user?.role === "ADMIN" || session?.user?.role === "SUPER_ADMIN"}
      v3Enabled={isVehiclesV3Enabled()}
      plannedMileageEnabled={isPlannedMileageEnabled()}
      trucks={trucks.map((t) => {
        const { entries, truncated } = limitHistory(t.assignments)
        return {
          id: t.id,
          currentMileage: t.currentMileage,
          maintenanceSummary: maintenanceSummary(t.maintenancePlan, t.maintenanceEntries, t.currentMileage, new Date()),
          matricule: t.matricule,
          marque: t.marque,
          modele: t.modele,
          active: t.active,
          archivedAt: t.archivedAt?.toISOString() ?? null,
          createdAt: t.createdAt.toISOString(),
          team: t.team,
          chauffeur: t.chauffeur,
          history: entries.map((a) => ({
            id: a.id,
            chauffeurName: a.chauffeur ? `${a.chauffeur.firstName} ${a.chauffeur.lastName}` : null,
            teamName: a.team?.name ?? null,
            reason: a.reason,
            startedAt: a.startedAt.toISOString(),
            endedAt: a.endedAt?.toISOString() ?? null,
          })),
          historyTruncated: truncated,
        }
      })}
      teams={teams}
      employees={employees}
    />
  )
}
