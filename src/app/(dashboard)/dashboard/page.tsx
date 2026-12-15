import type { Metadata } from "next"
import { auth } from "@/auth"
import { businessDay } from "@/lib/time/business-day"
import { prisma } from "@/lib/prisma"
import { redirect } from "next/navigation"
import Link from "next/link"
import {
  Users,
  Layers,
  Building2,
  UserCheck,
  Calendar,
  HardHat,
  TrendingUp,
  AlertCircle,
  ArrowRight,
  Clock,
  FileText,
  CalendarOff,
  Download,
  BedDouble,
} from "@/components/icons/icones"
import { loadHousingNeeds } from "@/lib/housing/housing-needs"
import { housingGeocoder } from "@/lib/housing/housing-geocode"
import { housingDashboardSummary, housingDashboardText } from "@/lib/housing/housing-dashboard"
import { cn } from "@/lib/utils"
import { AssignmentsChart } from "@/components/dashboard/AssignmentsChart"
import { WorksiteStatusChart } from "@/components/dashboard/WorksiteStatusChart"
import { NouvelleTacheDialog } from "@/components/tasks/NouvelleTacheDialog"
import { ProspectionBlock } from "@/components/dashboard/ProspectionBlock"
import { isProspectionNavVisible, isProspectionWatchEnabled } from "@/lib/prospection/prospection-feature-flag"
import { CountUp, Reveal, RevealGroup } from "@/components/dashboard/DashboardMotion"
import { NextInterventionCard } from "@/components/dashboard/NextInterventionCard"
import { isHrHoursEnabled } from "@/lib/hr-hours/hr-hours-feature-flag"
import { isHrAttendanceEnabled } from "@/lib/hr-hours/hr-attendance-feature-flag"
import { isHrComfortEnabled } from "@/lib/hr-hours/hr-comfort-feature-flag"
import { getHrTodo, hrTodoIsEmpty } from "@/lib/hr-hours/hr-todo.service"
import { teamScopeOf } from "@/lib/hr-hours/attendance.core"
import { HrTodoStrip } from "@/components/hr-hours/HrTodoStrip"
import { loadInterventionExtras } from "@/lib/dashboard/next-intervention-extras"
import { isFinanceDashboardEnabled } from "@/lib/finance-dashboard/finance-feature-flag"
import { FinanceOverview, FinanceReportView, FinanceTabs, viewFromParam, type DashboardView } from "@/components/dashboard/finance/FinanceDashboard"
import {
  AgendaRow, DashboardHero, LEAF, MonthCell, PANEL, Pill, SectionHeading, StatCard,
  greetingFirstName, startOfTodayUtc, toNextIntervention, type HeroProps,
} from "@/components/dashboard/DashboardBlocks"

export const metadata: Metadata = { title: "Tableau de bord" }

// Briques visuelles : voir src/components/dashboard/DashboardBlocks.tsx (design violet bleuté).

// ─── Dashboard Super Admin ───────────────────────────────────────────────────

/** `prospectionCompanyId` : société pour laquelle afficher la veille prospection (garde vérifiée par la page). */
async function SuperAdminDashboard({ hero, prospectionCompanyId }: { hero: HeroProps; prospectionCompanyId: string | null }) {
  const [companiesCount, usersCount] = await Promise.all([
    prisma.company.count({ where: { active: true } }),
    prisma.user.count({ where: { active: true } }),
  ])

  return (
    <div className="space-y-6">
      <DashboardHero {...hero} lead="Vue plateforme et pilotage de votre entreprise." />
      {prospectionCompanyId && <ProspectionBlock companyId={prospectionCompanyId} />}
      <section>
        <SectionHeading title="Plateforme" />
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-[1fr_1fr_1.3fr] [&>*]:min-w-0">
          <StatCard
            title="Entreprises actives"
            value={companiesCount}
            icon={Building2}
            description="Multi-tenant"
            color="blue"
            href="/super-admin/entreprises"
          />
          <StatCard
            title="Utilisateurs totaux"
            value={usersCount}
            icon={Users}
            description="Tous rôles confondus"
            color="green"
            href="/super-admin/entreprises"
          />
          <div className={cn(PANEL, "flex flex-col justify-center gap-1.5 p-[18px] sm:col-span-2 xl:col-span-1")}>
            <p className="text-sm font-bold text-pf-ink">Accès rapide</p>
            <p className="text-sm text-pf-muted">
              Gérez les entreprises depuis le menu{" "}
              <Link href="/super-admin/entreprises" className="rounded-sm font-semibold text-pf-primary-ink outline-none hover:underline focus-visible:ring-2 focus-visible:ring-pf-primary/60">Entreprises</Link>{" "}
              dans la barre latérale.
            </p>
          </div>
        </div>
      </section>
    </div>
  )
}

// ─── Dashboard Admin ─────────────────────────────────────────────────────────

/** `hero` absent : rendu sous « Mon entreprise » pour le Super Admin, sans second bandeau. */
/**
 * `finance` présent (drapeau FINANCE_DASHBOARD_ENABLED, ADMIN/SUPER_ADMIN) : onglets « Vue d'ensemble » / « Rapport
 * financier ». Vue d'ensemble = bloc financier en tête puis le contenu ci-dessous, inchangé ; rapport = onglet seul.
 */
interface FinanceDashboardParams { view: DashboardView; annee?: string; du?: string; au?: string; par?: string }

async function AdminDashboard({ companyId, hero, finance }: { companyId: string; hero?: HeroProps; finance?: FinanceDashboardParams }) {
  if (finance?.view === "finances") {
    return (
      <div className="space-y-6">
        {hero && <DashboardHero {...hero} lead="Rapport financier de votre entreprise." />}
        <FinanceTabs view="finances" />
        <FinanceReportView companyId={companyId} params={{ du: finance.du, au: finance.au, par: finance.par }} />
      </div>
    )
  }

  const now   = new Date()
  const day30 = new Date(now); day30.setDate(day30.getDate() - 29); day30.setHours(0,0,0,0)

  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1)
  const endOfMonth   = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59)

  // Logements : équipes sans logement à venir et séjours à vérifier (jamais bloquant pour le tableau de bord).
  const housingPromise = loadHousingNeeds(prisma, companyId, businessDay(now), housingGeocoder)
    .then(housingDashboardSummary)
    .catch((err) => {
      console.error("[tableau de bord] logements", err instanceof Error ? err.name : "Error")
      return null
    })

  const [
    employeesCount, teamsCount, clientsCount,
    worksitesByStatus, recentAssignments, pendingAbsences,
    dailyReportsCount, _signaturesCount, hoursResult, activeWorksites,
    taskEmployees, taskWorksites, nextAssignment,
  ] = await Promise.all([
    prisma.employee.count({ where: { companyId, active: true } }),
    prisma.team.count({ where: { companyId, active: true } }),
    prisma.client.count({ where: { companyId, active: true } }),
    prisma.worksite.groupBy({
      by: ["status"],
      where: { companyId },
      _count: { _all: true },
    }),
    prisma.assignment.findMany({
      where: { worksite: { companyId }, date: { gte: day30 } },
      select: { date: true },
    }),
    prisma.absence.count({ where: { companyId, status: "PENDING" } }),
    prisma.dailyReport.count({
      where: { worksite: { companyId }, date: { gte: startOfMonth, lte: endOfMonth } },
    }),
    prisma.signature.count({
      where: { assignment: { worksite: { companyId }, date: { gte: startOfMonth, lte: endOfMonth } } },
    }),
    prisma.dailyReport.aggregate({
      where: { worksite: { companyId }, date: { gte: startOfMonth, lte: endOfMonth } },
      _sum: { hoursWorked: true },
    }),
    prisma.worksite.count({
      where: { companyId, status: { in: ["IN_PROGRESS", "EXTENDED"] } },
    }),
    // Options du formulaire « Nouvelle tâche » — strictement filtrées par tenant.
    prisma.employee.findMany({
      where: { companyId, active: true },
      select: { id: true, firstName: true, lastName: true },
      orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
    }),
    prisma.worksite.findMany({
      where: { companyId },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    // Fiche « Prochaine intervention » : première affectation à venir de la société (lecture seule, filtrée par tenant).
    prisma.assignment.findFirst({
      where: { worksite: { companyId }, date: { gte: startOfTodayUtc() }, status: { in: ["PENDING", "CONFIRMED"] } },
      orderBy: { date: "asc" },
      select: {
        date: true, status: true,
        worksite: { select: { id: true, name: true, address: true, latitude: true, longitude: true } },
        team: { select: { name: true, members: { where: { leftAt: null }, select: { employee: { select: { firstName: true, lastName: true } } } } } },
      },
    }),
  ])
  // Heures RH, lot 7 : ce qui attend une décision (lecture seule, bornée par la société ; chaque compteur suit son drapeau).
  const hrTodo = isHrHoursEnabled() ? await getHrTodo(prisma, companyId, now, { attendance: isHrAttendanceEnabled(), comfort: isHrComfortEnabled() }) : null

  const housing = await housingPromise
  const nextExtras = nextAssignment ? await loadInterventionExtras(prisma, companyId, nextAssignment.worksite) : null
  const totalHours = hoursResult._sum.hoursWorked ?? 0
  const currentMonth = now.getMonth() + 1
  const currentYear  = now.getFullYear()
  const monthLabel = new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric" }).format(now)

  const worksitesCount = worksitesByStatus
    .filter((w) => ["PLANNED", "IN_PROGRESS", "EXTENDED"].includes(w.status))
    .reduce((s, w) => s + w._count._all, 0)

  // Graphique affectations : 30 derniers jours regroupés par semaine, dans l'ordre chronologique
  // (la dernière barre est la semaine en cours).
  const weekMap = new Map<number, { day: string; count: number }>()
  recentAssignments.forEach(({ date }) => {
    const d = new Date(date)
    const weekStart = new Date(d)
    weekStart.setDate(d.getDate() - ((d.getDay() + 6) % 7)) // lundi de la semaine (dimanche inclus)
    weekStart.setHours(0, 0, 0, 0)
    const week = weekMap.get(weekStart.getTime())
    if (week) week.count += 1
    else weekMap.set(weekStart.getTime(), {
      day: new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "short" }).format(weekStart),
      count: 1,
    })
  })
  const chartData = [...weekMap.entries()].sort(([a], [b]) => a - b).map(([, week]) => week)
  const totalAssignments = recentAssignments.length

  // Graphique statuts chantiers
  const statusMap: Record<string, number> = {}
  worksitesByStatus.forEach((w) => { statusMap[w.status] = w._count._all })
  const pieData = [
    { name: "Planifié",   value: statusMap["PLANNED"]     ?? 0, color: "#94a3b8", href: "/chantiers?etat=planned" },
    { name: "En cours",   value: statusMap["IN_PROGRESS"] ?? 0, color: "#5062e6", href: "/chantiers?etat=active" },
    { name: "Prolongé",   value: statusMap["EXTENDED"]    ?? 0, color: "#f59e0b", href: "/chantiers?etat=active" },
    { name: "Terminé",    value: statusMap["COMPLETED"]   ?? 0, color: "#22c55e", href: "/chantiers?etat=done" },
  ]

  const newTask = <NouvelleTacheDialog employees={taskEmployees} worksites={taskWorksites} />
  const lead =
    `${activeWorksites} chantier${activeWorksites > 1 ? "s" : ""} en cours` +
    (pendingAbsences > 0 ? ` · ${pendingAbsences} absence${pendingAbsences > 1 ? "s" : ""} à valider.` : ".")

  return (
    <RevealGroup className="space-y-6">
      <Reveal>
        {hero ? (
          <DashboardHero {...hero} lead={lead} actions={newTask} />
        ) : (
          <div className="flex items-center justify-end">{newTask}</div>
        )}
      </Reveal>

      {finance && (
        <Reveal className="space-y-4">
          <FinanceTabs view="apercu" />
          <FinanceOverview companyId={companyId} year={finance.annee} />
        </Reveal>
      )}

      {/* Heures RH, lot 7 : présences à valider, échéances proches, créneaux à remplacer (rien si tout est à zéro). */}
      {hrTodo && !hrTodoIsEmpty(hrTodo) && <Reveal><HrTodoStrip todo={hrTodo} /></Reveal>}

      {/* Alerte absences en attente */}
      {pendingAbsences > 0 && (
        <Reveal className="flex flex-wrap items-center gap-3 rounded-lg border border-pf-hotel/30 bg-pf-hotel-soft py-3 pl-4 pr-3.5">
          <span className={cn("grid h-8 w-8 shrink-0 place-items-center bg-pf-card text-pf-hotel", LEAF)}>
            <AlertCircle className="h-4 w-4" aria-hidden="true" />
          </span>
          <p className="text-sm text-pf-ink">
            <span className="font-bold">{pendingAbsences} absence{pendingAbsences > 1 ? "s" : ""}</span> en attente de validation.
          </p>
          <Link
            href="/absences"
            className="ml-[44px] inline-flex items-center gap-1.5 rounded-md border border-pf-hotel/30 bg-pf-card px-3 py-1.5 text-sm font-bold text-pf-ink outline-none transition-colors hover:bg-pf-card/80 focus-visible:ring-2 focus-visible:ring-pf-primary/60 sm:ml-auto"
          >
            Voir les absences <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </Reveal>
      )}

      {/* Logements : équipes sans logement à venir, séjours à vérifier */}
      {housing && (
        <Reveal className="flex flex-wrap items-center gap-3 rounded-lg border border-pf-hotel/30 bg-pf-hotel-soft py-3 pl-4 pr-3.5">
          <span className={cn("grid h-8 w-8 shrink-0 place-items-center bg-pf-card text-pf-hotel", LEAF)}>
            <BedDouble className="h-4 w-4" aria-hidden="true" />
          </span>
          <p className="text-sm font-bold text-pf-ink">{housingDashboardText(housing)}</p>
          <Link
            href="/logements"
            className="ml-[44px] inline-flex items-center gap-1.5 rounded-md border border-pf-hotel/30 bg-pf-card px-3 py-1.5 text-sm font-bold text-pf-ink outline-none transition-colors hover:bg-pf-card/80 focus-visible:ring-2 focus-visible:ring-pf-primary/60 sm:ml-auto"
          >
            Voir les logements <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </Reveal>
      )}

      {/* KPIs */}
      <Reveal>
        <SectionHeading title="Effectifs & activité">
          <span className="text-xs text-pf-muted">Données actives</span>
        </SectionHeading>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard title="Employés"          value={employeesCount} icon={Users}    description="Actifs"                              color="blue"   href="/employes" />
          <StatCard title="Équipes"           value={teamsCount}     icon={Layers}   description="Actives"                             color="green"  href="/equipes" />
          <StatCard title="Clients"           value={clientsCount}   icon={UserCheck} description="Actifs"                             color="orange" href="/clients" />
          <StatCard title="Chantiers actifs"  value={worksitesCount} icon={HardHat}  description="Planifiés, en cours ou prolongés"    color="purple" href="/chantiers" />
        </div>
      </Reveal>

      {/* Prochaine intervention + KPIs mensuels */}
      <div className="grid grid-cols-1 gap-3.5 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <Reveal>
          <NextInterventionCard intervention={nextAssignment ? toNextIntervention(nextAssignment, nextExtras ?? undefined) : null} />
        </Reveal>
        <Reveal className="flex flex-col">
          <SectionHeading title={`Ce mois-ci · ${monthLabel}`}>
            <a
              href={`/api/pdf/mensuel?month=${currentMonth}&year=${currentYear}`}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-pf-line bg-pf-card px-3.5 py-2 text-xs font-bold text-pf-primary-ink outline-none transition-colors hover:bg-pf-primary-soft focus-visible:ring-2 focus-visible:ring-pf-primary/60 motion-reduce:transition-none"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Export PDF<span className="hidden sm:inline"> mensuel</span></span>
            </a>
          </SectionHeading>
          <div className={cn(PANEL, "grid flex-1 grid-cols-2 overflow-hidden")}>
            <MonthCell index={0} title="Heures totales" value={Math.round(totalHours)} unit="h" icon={Clock} description="Rapports du mois" color="blue" href="/rapports" />
            <MonthCell index={1} title="Rapports journaliers" value={dailyReportsCount} icon={FileText} description="Ce mois" color="green" href="/rapports" />
            <MonthCell index={2} title="Chantiers en cours" value={activeWorksites} icon={HardHat} description="En cours ou prolongés" color="slate" href="/chantiers?etat=active" />
            <MonthCell index={3} title="Absences en attente" value={pendingAbsences} icon={CalendarOff} description="À valider" color="amber" warn={pendingAbsences > 0} href="/absences" />
          </div>
        </Reveal>
      </div>

      {/* Graphiques */}
      <Reveal className="grid grid-cols-1 gap-3.5 lg:grid-cols-[1.65fr_1fr]">
        <div className={cn(PANEL, "px-5 pb-4 pt-[18px]")}>
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="flex items-center gap-2 text-sm font-bold text-pf-ink">
                <TrendingUp className="h-4 w-4 text-pf-primary" aria-hidden="true" /> Affectations
              </h3>
              <p className="mt-1 text-xs text-pf-muted">30 derniers jours, par semaine</p>
              <Link href="/planning" className="mt-1.5 inline-block rounded-sm text-[12.5px] font-bold text-pf-primary-ink outline-none hover:underline focus-visible:ring-2 focus-visible:ring-pf-primary/60">Voir le planning →</Link>
            </div>
            <p className="text-right font-display text-[26px] font-extrabold leading-none tracking-[-0.03em] text-pf-ink tabular-nums">
              <CountUp value={totalAssignments} />
              <span className="mt-1 block font-sans text-[11.5px] font-medium tracking-normal text-pf-muted">
                affectation{totalAssignments > 1 ? "s" : ""}
              </span>
            </p>
          </div>
          <div className="mt-3">
            {chartData.length > 0 ? (
              <AssignmentsChart data={chartData} />
            ) : (
              <div className="flex h-[180px] items-center justify-center text-sm text-pf-muted">
                Aucune affectation récente
              </div>
            )}
          </div>
        </div>

        <div className={cn(PANEL, "flex flex-col px-5 pb-4 pt-[18px]")}>
          <h3 className="flex items-center gap-2 text-sm font-bold text-pf-ink">
            <HardHat className="h-4 w-4 text-pf-primary" aria-hidden="true" /> Répartition des chantiers
          </h3>
          <p className="mt-1 text-xs text-pf-muted">
            Tous statuts ·{" "}
            <Link href="/chantiers?etat=all" className="rounded-sm font-bold text-pf-primary-ink outline-none hover:underline focus-visible:ring-2 focus-visible:ring-pf-primary/60">Voir les chantiers →</Link>
          </p>
          <div className="flex flex-1 items-center pt-3">
            <div className="w-full">
              <WorksiteStatusChart data={pieData} />
            </div>
          </div>
        </div>
      </Reveal>

      {/* Bannière onboarding si l'entreprise est vide */}
      {employeesCount === 0 && clientsCount === 0 && (
        <Reveal className="flex items-center justify-between gap-4 rounded-lg border border-dashed border-pf-primary/40 bg-pf-primary-soft px-5 py-4">
          <div>
            <p className="text-sm font-bold text-pf-primary-ink">Configurez votre espace</p>
            <p className="mt-0.5 text-xs text-pf-muted">Suivez le guide de démarrage pour créer vos équipes et chantiers.</p>
          </div>
          <a
            href="/onboarding"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-pf-primary px-4 py-2 text-xs font-bold text-white transition-transform motion-reduce:transition-none"
          >
            Démarrer <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
        </Reveal>
      )}
    </RevealGroup>
  )
}

// ─── Dashboard Chef d'équipe ─────────────────────────────────────────────────

async function TeamLeaderDashboard({
  userId,
  companyId,
  hero,
}: {
  userId: string
  companyId: string
  hero: HeroProps
}) {
  const employee = await prisma.employee.findFirst({
    where: { userId, companyId },
    include: {
      ledTeams: {
        where: { active: true },
        include: {
          members: {
            where: { leftAt: null },
            include: { employee: true },
          },
          assignments: {
            where: {
              date: { gte: startOfTodayUtc() },
              status: { in: ["PENDING", "CONFIRMED"] },
            },
            include: { worksite: true },
            orderBy: { date: "asc" },
            take: 5,
          },
        },
      },
    },
  })

  const team = employee?.ledTeams[0]
  // Heures RH, lot 7 : présences de l'équipe à valider (mêmes règles que la page : équipes actives, membres actuels, soi exclu).
  const hrTodo = employee?.active && employee.ledTeams.length > 0 && isHrHoursEnabled() && isHrAttendanceEnabled()
    ? await getHrTodo(prisma, companyId, new Date(), { attendance: true, comfort: false }, teamScopeOf(employee.id, employee.ledTeams))
    : null

  const next = team?.assignments[0]
  const nextExtras = next ? await loadInterventionExtras(prisma, companyId, next.worksite) : null
  return (
    <RevealGroup className="space-y-6">
      <Reveal><DashboardHero {...hero} lead="Votre équipe et ses prochaines affectations." /></Reveal>
      {hrTodo && <Reveal><HrTodoStrip todo={hrTodo} teamOnly /></Reveal>}
      <Reveal className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
        <StatCard
          title="Membres dans mon équipe"
          value={team?.members.length ?? 0}
          icon={Users}
          description={team ? `Équipe ${team.name}` : "Aucune équipe assignée"}
          color="blue"
          href="/equipes"
        />
        <StatCard
          title="Affectations à venir"
          value={team?.assignments.length ?? 0}
          icon={Calendar}
          description="Dans les prochains jours"
          color="green"
          href="/planning/equipe"
        />
      </Reveal>

      <Reveal>
        <NextInterventionCard intervention={next && team ? toNextIntervention({ ...next, team }, nextExtras ?? undefined) : null} />
      </Reveal>

      {team && team.assignments.length > 0 && (
        <Reveal className={cn(PANEL, "p-2")}>
          <h3 className="px-3 pb-2.5 pt-3 text-[15px] font-bold text-pf-ink">Prochaines affectations</h3>
          {team.assignments.map((a) => (
            <AgendaRow key={a.id} date={a.date} title={a.worksite.name} href={`/chantiers/${a.worksite.id}`}>
              {a.status === "CONFIRMED" ? (
                <Pill tone="ok">Confirmé</Pill>
              ) : a.status === "REFUSED" ? (
                <Pill tone="ko">Refusé</Pill>
              ) : (
                <Pill tone="wait">En attente</Pill>
              )}
            </AgendaRow>
          ))}
        </Reveal>
      )}
    </RevealGroup>
  )
}

// ─── Dashboard Employé ───────────────────────────────────────────────────────

async function EmployeeDashboard({ userId, companyId, days, hero }: { userId: string; companyId: string; days: 7 | 30; hero: HeroProps }) {
  const today = new Date()
  today.setHours(0, 0, 0, 0)

  const toDate = new Date(today)
  toDate.setDate(toDate.getDate() + days)

  const employee = await prisma.employee.findFirst({
    where: { userId, companyId },
    include: {
      teamMemberships: {
        where: { leftAt: null },
        include: { team: { include: { leader: true } } },
      },
      employeeAssignments: {
        where: { date: { gte: today, lte: toDate } },
        include: {
          assignment: {
            include: { worksite: true },
          },
        },
        orderBy: { date: "asc" },
      },
    },
  })

  const currentTeam = employee?.teamMemberships[0]?.team

  const next = employee?.employeeAssignments[0]
  const nextExtras = next ? await loadInterventionExtras(prisma, companyId, next.assignment.worksite) : null
  return (
    <RevealGroup className="space-y-6">
      <Reveal><DashboardHero {...hero} lead={`Votre planning des ${days} prochains jours.`} /></Reveal>
      <Reveal className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
        <StatCard
          title="Mon équipe"
          value={currentTeam?.name ?? "—"}
          icon={Layers}
          description={
            currentTeam
              ? `Chef : ${currentTeam.leader.firstName} ${currentTeam.leader.lastName}`
              : "Non assigné à une équipe"
          }
          color="blue"
          href="/planning/moi"
        />
        <StatCard
          title="Jours planifiés"
          value={employee?.employeeAssignments.length ?? 0}
          icon={Calendar}
          description={`${days} prochains jours`}
          color="green"
          href="/planning/moi"
        />
      </Reveal>

      <Reveal>
        <NextInterventionCard
          intervention={next ? toNextIntervention({ date: next.date, status: next.assignment.status, worksite: next.assignment.worksite, team: currentTeam ? { name: currentTeam.name, members: [] } : null }, nextExtras ?? undefined) : null}
        />
      </Reveal>

      <Reveal className={cn(PANEL, "p-2")}>
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 pb-2.5 pt-3">
          <h3 className="text-[15px] font-bold text-pf-ink">Mon planning ({days} jours)</h3>
          {/* Toggle 7 / 30 jours */}
          <div className="flex items-center gap-0.5 rounded-xl border border-pf-line bg-pf-bg2 p-[3px]">
            <Link
              href="/dashboard?days=7"
              className={`rounded-[9px] px-3 py-1.5 text-[12.5px] font-semibold transition-colors ${
                days === 7 ? "bg-pf-card text-pf-primary-ink" : "text-pf-muted hover:text-pf-ink"
              }`}
            >
              7 jours
            </Link>
            <Link
              href="/dashboard?days=30"
              className={`rounded-[9px] px-3 py-1.5 text-[12.5px] font-semibold transition-colors ${
                days === 30 ? "bg-pf-card text-pf-primary-ink" : "text-pf-muted hover:text-pf-ink"
              }`}
            >
              30 jours
            </Link>
          </div>
        </div>
        {employee && employee.employeeAssignments.length > 0 ? (
          employee.employeeAssignments.map((ea) => (
            <AgendaRow key={ea.id} date={ea.date} title={ea.assignment.worksite.name} href={`/chantiers/${ea.assignment.worksite.id}`}>
              <Pill tone="plan">Planifié</Pill>
            </AgendaRow>
          ))
        ) : (
          <p className="py-6 text-center text-sm text-pf-muted">
            Aucun chantier planifié dans les {days} prochains jours.
          </p>
        )}
      </Reveal>
    </RevealGroup>
  )
}

// ─── Page principale Dashboard ───────────────────────────────────────────────

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ days?: string; vue?: string; annee?: string; du?: string; au?: string; par?: string }>
}) {
  const session = await auth()
  if (!session?.user) redirect("/login")

  const { days: daysParam, vue, annee, du, au, par } = await searchParams
  const planningDays: 7 | 30 = daysParam === "30" ? 30 : 7

  const { id: userId, role, companyId, name } = session.user

  const greeting = (() => {
    const h = new Date().getHours()
    if (h < 12) return "Bonjour"
    if (h < 18) return "Bon après-midi"
    return "Bonsoir"
  })()

  const roleLabel: Record<string, string> = {
    SUPER_ADMIN: "Super Administrateur",
    ADMIN: "Administrateur",
    TEAM_LEADER: "Chef d'équipe",
    EMPLOYEE: "Employé",
    CLIENT: "Client",
  }

  // Prénom de l'accueil : fiche employé liée au compte (société active), sinon le nom du compte.
  const greetingEmployee = companyId
    ? await prisma.employee.findFirst({ where: { userId, companyId }, select: { firstName: true } }).catch(() => null)
    : null
  // Sinon, le nom enregistré sur le compte (lu en base, à jour après « Mon profil »).
  const greetingAccount = greetingEmployee ? null
    : await prisma.user.findUnique({ where: { id: userId }, select: { name: true } }).catch(() => null)

  const hero: HeroProps = {
    greeting,
    firstName: greetingEmployee?.firstName?.trim() || greetingFirstName(greetingAccount?.name ?? name),
    dateLabel: new Date().toLocaleDateString("fr-FR", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    }),
    roleLabel: roleLabel[role] ?? role,
  }

  // Tableau de bord financier : drapeau serveur + ADMIN/SUPER_ADMIN avec société (sinon accueil strictement inchangé).
  const finance: FinanceDashboardParams | undefined =
    isFinanceDashboardEnabled() && (role === "ADMIN" || role === "SUPER_ADMIN") && companyId
      ? { view: viewFromParam(vue), annee, du, au, par }
      : undefined

  // Contenu selon le rôle ; sans contenu propre au rôle, le bandeau d'accueil reste affiché seul.
  if (role === "SUPER_ADMIN") {
    // Veille prospection : drapeau serveur + SUPER_ADMIN + société active (même garde que la page /opportunites).
    const prospectionVisible = isProspectionNavVisible({ enabled: isProspectionWatchEnabled(), role, companyId })
    return (
      <DashboardV2 className="space-y-6">
        <SuperAdminDashboard hero={hero} prospectionCompanyId={prospectionVisible && companyId ? companyId : null} />
        {companyId && (
          <>
            <div className="flex items-center gap-3 pt-2">
              <div className="h-px flex-1 bg-pf-line" />
              <span className="text-xs font-bold text-pf-muted">Mon entreprise</span>
              <div className="h-px flex-1 bg-pf-line" />
            </div>
            <AdminDashboard companyId={companyId} finance={finance} />
          </>
        )}
      </DashboardV2>
    )
  }

  if (role === "ADMIN" && companyId) return <DashboardV2><AdminDashboard companyId={companyId} hero={hero} finance={finance} /></DashboardV2>

  if (role === "TEAM_LEADER" && companyId) {
    return <DashboardV2><TeamLeaderDashboard userId={userId} companyId={companyId} hero={hero} /></DashboardV2>
  }

  if (role === "EMPLOYEE" && companyId) {
    return <DashboardV2><EmployeeDashboard companyId={companyId} userId={userId} days={planningDays} hero={hero} /></DashboardV2>
  }

  return <DashboardV2><DashboardHero {...hero} /></DashboardV2>
}

/** Racine du tableau de bord : marqueur `data-dashboard-v2` (vrai thème sombre et fond bleu nuit, voir globals.css). */
function DashboardV2({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div data-dashboard-v2="" className={cn("text-pf-ink", className)}>{children}</div>
}
