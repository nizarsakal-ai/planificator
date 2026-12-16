import type { Metadata } from "next"
import { auth } from "@/auth"
import { redirect, notFound } from "next/navigation"
import { resolveWorksiteViewer, worksiteAccessWhere } from "@/lib/chantiers/worksite-access"
import { prisma } from "@/lib/prisma"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { MapPin, Calendar, Clock, Users, HardHat, FileText, Download, Mail, Truck, AlertTriangle } from "@/components/icons/icones"
import { initialRecipientState } from "@/lib/chantiers/photo-recipients"
import { canReadPhotoRecipients } from "@/lib/chantiers/photo-recipients-access"
import { consultationPhotoRecipients } from "@/lib/acquisition/conversion/consultation-photo-recipients"
import { ChantierStatusActions } from "@/components/chantiers/ChantierStatusActions"
import { ChantierEditForm } from "@/components/chantiers/ChantierEditForm"
import { AffecterEquipeForm } from "@/components/chantiers/AffecterEquipeForm"
import { DocumentsSection } from "@/components/chantiers/DocumentsSection"
import { DeleteChantierButton } from "@/components/chantiers/DeleteChantierButton"
import { DeleteAssignmentBlockButton } from "@/components/chantiers/DeleteAssignmentBlockButton"
import { RemoveEmployeeFromBlockButton } from "@/components/chantiers/RemoveEmployeeFromBlockButton"
import { AddEmployeeToBlockButton } from "@/components/chantiers/AddEmployeeToBlockButton"
import { lastCancellationWhere, readCancellation } from "@/lib/chantiers/worksite-cancellation.core"
import { groupAssignmentBlocks } from "@/lib/chantiers/assignment-blocks"
import { canShowAffecterEquipeForm } from "@/lib/chantiers/assignment-ui-policy"
import { assignableTrucksFor, worksiteTeamVehicles, worksiteTourHref } from "@/lib/chantiers/worksite-vehicles"
import { AssignTruckToTeam } from "@/components/chantiers/AssignTruckToTeam"
import { imprimerieWorksiteHref } from "@/lib/imprimerie/production"
import { isVehiclesV3Enabled } from "@/lib/vehicules/v3/v3-feature-flag"
import Link from "next/link"
import { ChantierHousingCostCard } from "@/components/chantiers/ChantierHousingCostCard"
import { loadWorksiteHousingCost, type WorksiteHousingCost } from "@/lib/housing/housing-cost-by-worksite"

export const metadata: Metadata = { title: "Détail chantier" }

const statusLabels: Record<string, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  PLANNED:     { label: "Planifié",  variant: "secondary" },
  IN_PROGRESS: { label: "En cours", variant: "default" },
  EXTENDED:    { label: "Prolongé", variant: "outline" },
  COMPLETED:   { label: "Terminé",  variant: "secondary" },
  ARCHIVED:    { label: "Archivé",  variant: "secondary" },
  DELAYED:     { label: "Décalé",   variant: "destructive" },
  CANCELLED:   { label: "Annulé",   variant: "destructive" },
}

function formatDate(date: Date | null) {
  if (!date) return "Dates à définir"
  return new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "long", year: "numeric" }).format(date)
}

function formatDateShort(date: Date | null) {
  if (!date) return "À définir"
  return new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "short" }).format(date)
}

function formatDateRange(start: Date | null, end: Date | null) {
  if (!start && !end) return "Dates à définir"
  return `${formatDate(start)} → ${formatDate(end)}`
}

export default async function ChantierDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const session = await auth()
  if (!session?.user) redirect("/login")

  const isAdmin      = ["ADMIN", "SUPER_ADMIN"].includes(session.user.role)
  const isTeamLeader = session.user.role === "TEAM_LEADER"
  const isEmployee   = session.user.role === "EMPLOYEE"
  if (!isAdmin && !isTeamLeader && !isEmployee) redirect("/dashboard")

  // Règle d'accès partagée avec la liste, le calendrier et les documents (src/lib/chantiers/worksite-access.ts).
  const viewer = await resolveWorksiteViewer(prisma, session.user)
  const scope = worksiteAccessWhere(viewer)
  if (!scope) redirect("/dashboard")

  const [chantier, teams, clients, allEmployees] = await Promise.all([
    prisma.worksite.findFirst({
      where: {
        id,
        companyId: session.user.companyId!,
        ...scope,
      },
      include: {
        client: { select: { name: true } },
        company: { select: { active: true } },
        assignments: {
          include: {
            team: { select: { name: true, color: true } },
            employeeAssignments: {
              include: {
                employee: { select: { id: true, firstName: true, lastName: true } },
              },
            },
          },
          orderBy: { date: "asc" },
        },
        extensions: { orderBy: { createdAt: "desc" } },
        documents:  { orderBy: { uploadedAt: "desc" } },
      },
    }),
    prisma.team.findMany({
      where: { companyId: session.user.companyId!, active: true },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    prisma.client.findMany({
      where: { companyId: session.user.companyId!, active: true },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    prisma.employee.findMany({
      where: { companyId: session.user.companyId!, active: true },
      select: { id: true, firstName: true, lastName: true },
      orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
    }),
  ])

  if (!chantier) notFound()

  // Coût des logements des équipes : réservé aux administrateurs, jamais bloquant pour la page.
  const housingCost: WorksiteHousingCost | null = isAdmin
    ? await loadWorksiteHousingCost(prisma, session.user.companyId!, chantier.id).catch((err) => {
        console.error("[chantier] coût logements", err instanceof Error ? err.name : "Error")
        return null
      })
    : null

  const cancellation = chantier.status === "CANCELLED"
    ? readCancellation(await prisma.historyLog.findFirst({
        where: lastCancellationWhere(session.user.companyId!, chantier.id),
        orderBy: { createdAt: "desc" },
        select: { createdAt: true, newValue: true },
      }))
    : null

  // Demandes encore à faire (logement, location…) : réservées aux administrateurs, comme l'écran Tâches.
  const cancellationTasks = isAdmin && cancellation && cancellation.followUpTaskIds.length > 0
    ? await prisma.task.findMany({
        where: { id: { in: cancellation.followUpTaskIds }, companyId: session.user.companyId!, status: { not: "DONE" } },
        orderBy: { dueDate: "asc" },
        select: { id: true, title: true, dueDate: true },
      })
    : []

  const imprimerieHref = chantier.company.active
    ? imprimerieWorksiteHref(session.user, chantier)
    : undefined

  // Destinataires des photos : lus SEULEMENT pour un SUPER_ADMIN confirmé EN BASE (compte actif, rôle global, entreprise
  // active) — une session périmée ne lit aucune adresse ; rien n'est sérialisé vers les autres rôles.
  const isSuperAdmin = await canReadPhotoRecipients(prisma, session)
  const photoRecipientRows = isSuperAdmin
    ? await prisma.worksitePhotoRecipient.findMany({
        where: { worksiteId: chantier.id, companyId: session.user.companyId! },
        orderBy: { position: "asc" },
        select: { label: true, email: true, active: true },
      })
    : []
  // Chantier issu d'une consultation, liste jamais configurée et sans adresse historique : le contact de la
  // consultation est SUGGÉRÉ (bouton explicite « Ajouter comme destinataire »), jamais enregistré d'office ici.
  // Les chantiers convertis depuis le 16/11/2026 reçoivent ces destinataires dès la conversion.
  const consultationSuggestion =
    isSuperAdmin && chantier.photoRecipientsConfiguredAt === null && !chantier.clientContact
      ? await loadConsultationRecipientSuggestion(chantier.id, session.user.companyId!)
      : null
  const photoRecipientState = isSuperAdmin
    ? initialRecipientState({
        recipients: photoRecipientRows,
        configuredAt: chantier.photoRecipientsConfiguredAt,
        clientContact: chantier.clientContact ?? consultationSuggestion,
      })
    : null

  const status = statusLabels[chantier.status] ?? { label: chantier.status, variant: "secondary" as const }

  // Véhicule et chauffeur : équipe affectée → camion de l'équipe → chauffeur du camion.
  const assignedTeamIds = [...new Set(chantier.assignments.map((a) => a.teamId))]
  const teamTrucks = assignedTeamIds.length > 0 && (isAdmin || isTeamLeader)
    ? await prisma.truck.findMany({
        where: { companyId: session.user.companyId!, active: true, teamId: { in: assignedTeamIds } },
        select: {
          id: true, matricule: true, marque: true, modele: true, teamId: true,
          chauffeur: { select: { firstName: true, lastName: true } },
        },
      })
    : []
  const todayParis = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date())
  const teamVehicles = (isAdmin || isTeamLeader)
    ? worksiteTeamVehicles({
        assignments: chantier.assignments.map((a) => ({ teamId: a.teamId, teamName: a.team.name, date: a.date })),
        trucks: teamTrucks.flatMap((t) => t.teamId ? [{
          id: t.id, matricule: t.matricule, marque: t.marque, modele: t.modele, teamId: t.teamId,
          chauffeurName: t.chauffeur ? `${t.chauffeur.firstName} ${t.chauffeur.lastName}`.trim() : null,
        }] : []),
        today: todayParis,
      })
    : []
  const canPlanTours = isAdmin && isVehiclesV3Enabled()
  // Véhicules affectables depuis la fiche (administrateurs), seulement si une équipe planifiée n'en a pas.
  const fleet = isAdmin && teamVehicles.some((v) => !v.truck)
    ? (await prisma.truck.findMany({
        where: { companyId: session.user.companyId!, active: true, archivedAt: null },
        select: { id: true, matricule: true, marque: true, modele: true, team: { select: { id: true, name: true } }, chauffeur: { select: { firstName: true, lastName: true } } },
        orderBy: { matricule: "asc" },
        take: 200,
      })).map((t) => ({
        id: t.id, matricule: t.matricule,
        label: [t.marque, t.modele].filter((x) => x && x.trim()).join(" ") || "Véhicule",
        chauffeurName: t.chauffeur ? `${t.chauffeur.firstName} ${t.chauffeur.lastName}`.trim() : null,
        team: t.team,
      }))
    : []

  // Calcul des blocs groupés
  const assignmentBlocks = groupAssignmentBlocks(chantier.assignments)

  // Dernier jour couvert + suggestion de relève
  const lastCoveredDate = chantier.assignments.length > 0
    ? chantier.assignments.reduce<Date | null>(
        (max, a) => (!max || a.date > max ? a.date : max),
        null
      )
    : null

  const nextRelayDate =
    lastCoveredDate && chantier.endDate && lastCoveredDate < chantier.endDate
      ? new Date(lastCoveredDate.getTime() + 86400000).toISOString().split("T")[0]
      : undefined

  const lastCoveredDateStr = lastCoveredDate?.toISOString().split("T")[0]

  // Timeline : uniquement si dates chantier connues
  const hasWorksiteDates = Boolean(chantier.startDate && chantier.endDate)
  const totalMs = hasWorksiteDates
    ? chantier.endDate!.getTime() - chantier.startDate!.getTime() + 86400000
    : 0
  const totalDays = totalMs > 0 ? totalMs / 86400000 : 0

  return (
    <div className="space-y-6">
      {/* En-tête */}
      <div className="flex items-start justify-between">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-xl bg-slate-100 flex items-center justify-center">
            <HardHat className="h-6 w-6 text-slate-500" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-slate-900">{chantier.name}</h1>
            <p className="text-sm text-slate-500">{chantier.client.name}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {isAdmin && (
            <DeleteChantierButton worksiteId={chantier.id} worksiteName={chantier.name} />
          )}
          <a
            href={`/api/pdf/chantier/${chantier.id}`}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
          >
            <Download className="h-4 w-4" />
            Export PDF
          </a>
          <Badge variant={status.variant} className="text-sm px-3 py-1">{status.label}</Badge>
        </div>
      </div>

      {chantier.status === "CANCELLED" && (
        <div role="status" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          <div>
            <p className="font-medium">Chantier annulé{cancellation ? ` le ${formatDate(cancellation.date)}` : ""}</p>
            {cancellation && <p className="whitespace-pre-wrap break-words">Motif : {cancellation.reason}</p>}
            {cancellationTasks.length > 0 && (
              <div className="mt-2">
                <p className="font-medium">Reste à faire :</p>
                <ul className="list-disc space-y-0.5 pl-5">
                  {cancellationTasks.map((t) => (
                    <li key={t.id}>{t.title}{t.dueDate ? ` (avant le ${formatDate(t.dueDate)} inclus)` : ""}</li>
                  ))}
                </ul>
                <Link href="/taches" className="mt-1 inline-block underline">Voir les tâches</Link>
              </div>
            )}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Colonne gauche — infos + actions */}
        <div className="lg:col-span-1 space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <CardTitle className="text-sm font-semibold text-slate-700">Informations</CardTitle>
                {isAdmin && (
                  <ChantierEditForm
                    worksiteId={chantier.id}
                    clients={clients}
                    coordinates={{ latitude: chantier.latitude, longitude: chantier.longitude }}
                    defaultValues={{
                      name:        chantier.name,
                      description: chantier.description ?? "",
                      address:     chantier.address     ?? "",
                      clientId:    chantier.clientId,
                      startDate:   chantier.startDate
                        ? chantier.startDate.toISOString().split("T")[0]
                        : "",
                      endDate:     chantier.endDate
                        ? chantier.endDate.toISOString().split("T")[0]
                        : "",
                      dailyHours:  chantier.dailyHours,
                    }}
                    {...(photoRecipientState ? { photoRecipients: photoRecipientState } : {})}
                  />
                )}
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              {photoRecipientState && (
                <div className="flex items-start gap-2 text-sm text-slate-600">
                  <Mail className="h-4 w-4 shrink-0 mt-0.5 text-slate-400" />
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="text-xs text-slate-500">Destinataires des photos</p>
                    {photoRecipientRows.length === 0 ? (
                      <p className="text-slate-400 italic">{chantier.photoRecipientsConfiguredAt ? "Aucun destinataire (liste vidée)" : "Non configurés"}</p>
                    ) : (
                      <ul className="space-y-0.5">
                        {photoRecipientRows.map((r) => (
                          <li key={r.email} className={`break-all ${r.active ? "text-slate-700" : "text-slate-400 line-through"}`}>
                            {r.label ? `${r.label} — ` : ""}{r.email}{r.active ? "" : " (inactif)"}
                          </li>
                        ))}
                      </ul>
                    )}
                    {photoRecipientState.historicSuggestion && (
                      <p className="text-xs text-amber-700 break-all">
                        {consultationSuggestion ? "Contact de la consultation (à ajouter via Modifier)" : "Adresse historique (non utilisée)"} : {photoRecipientState.historicSuggestion}
                      </p>
                    )}
                  </div>
                </div>
              )}
              {chantier.address && (
                <div className="flex items-start gap-2 text-sm text-slate-600">
                  <MapPin className="h-4 w-4 shrink-0 mt-0.5 text-slate-400" />
                  {chantier.address}
                </div>
              )}
              <div className="flex items-center gap-2 text-sm text-slate-600">
                <Calendar className="h-4 w-4 shrink-0 text-slate-400" />
                <span>{formatDateRange(chantier.startDate, chantier.endDate)}</span>
              </div>
              <div className="flex items-center gap-2 text-sm text-slate-600">
                <Clock className="h-4 w-4 shrink-0 text-slate-400" />
                {chantier.dailyHours}h / jour
              </div>
              {chantier.description && (
                <div className="flex items-start gap-2 text-sm text-slate-600">
                  <FileText className="h-4 w-4 shrink-0 mt-0.5 text-slate-400" />
                  <span className="whitespace-pre-wrap">{chantier.description}</span>
                </div>
              )}
              {imprimerieHref && (
                <Button asChild variant="outline" size="sm">
                  <a href={imprimerieHref}>Ouvrir le suivi Imprimerie</a>
                </Button>
              )}
            </CardContent>
          </Card>

          {housingCost && <ChantierHousingCostCard cost={housingCost} />}

          {isAdmin && (
            <ChantierStatusActions
              worksiteId={chantier.id}
              currentStatus={chantier.status}
              endDate={chantier.endDate}
            />
          )}
        </div>

        {/* Colonne droite — affectations */}
        <div className="lg:col-span-2 space-y-4">
          {/* Formulaire d'affectation — visible ADMIN/SUPER_ADMIN sauf ARCHIVED
              (y compris COMPLETED / endDate passée : correction après auto-complete cron) */}
          {canShowAffecterEquipeForm({ role: session.user.role, status: chantier.status }) && (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-sm font-semibold text-slate-700">
                  Affecter une équipe
                </CardTitle>
              </CardHeader>
              <CardContent>
                <AffecterEquipeForm
                  worksiteId={chantier.id}
                  teams={teams}
                  worksiteStartDate={
                    chantier.startDate
                      ? chantier.startDate.toISOString().split("T")[0]
                      : ""
                  }
                  worksiteEndDate={
                    chantier.endDate
                      ? chantier.endDate.toISOString().split("T")[0]
                      : ""
                  }
                  nextRelayDate={nextRelayDate}
                  lastCoveredDate={lastCoveredDateStr}
                />
              </CardContent>
            </Card>
          )}

          {/* Planning des équipes */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-semibold text-slate-700 flex items-center gap-2">
                <Users className="h-4 w-4" />
                Planning des équipes
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {/* Timeline visuelle — uniquement si plage chantier connue */}
              {assignmentBlocks.length > 0 && hasWorksiteDates && (
                <div className="space-y-1.5">
                  <div className="flex justify-between text-[10px] text-slate-400 px-0.5">
                    <span>{formatDateShort(chantier.startDate)}</span>
                    <span>{formatDateShort(chantier.endDate)}</span>
                  </div>
                  <div className="relative h-7 bg-slate-100 rounded-lg overflow-hidden">
                    {/* Barre grise "non couvert" visible en fond */}
                    {[...assignmentBlocks]
                      .sort((a, b) => a.startDate.getTime() - b.startDate.getTime())
                      .map((block, i) => {
                        const left  = Math.max(0, (block.startDate.getTime() - chantier.startDate!.getTime()) / (totalDays * 86400000) * 100)
                        const width = Math.min(100 - left, (block.dayCount / totalDays) * 100)
                        return (
                          <div
                            key={`tl-${block.teamId}-${i}`}
                            className="absolute h-full flex items-center justify-center text-[10px] font-semibold text-white overflow-hidden"
                            style={{
                              left:            `${left}%`,
                              width:           `${Math.max(width, 0.5)}%`,
                              backgroundColor: block.teamColor ?? "#0f3460",
                              opacity:         0.85,
                            }}
                            title={`${block.teamName} : ${formatDateShort(block.startDate)} → ${formatDateShort(block.endDate)}`}
                          >
                            {width > 12 ? block.teamName : ""}
                          </div>
                        )
                      })}
                  </div>
                  {/* Légende équipes */}
                  <div className="flex flex-wrap gap-2 pt-0.5">
                    {[...new Map(assignmentBlocks.map((b) => [b.teamId, b])).values()].map((b) => (
                      <span key={b.teamId} className="flex items-center gap-1 text-[11px] text-slate-500">
                        <span
                          className="inline-block w-2.5 h-2.5 rounded-sm shrink-0"
                          style={{ backgroundColor: b.teamColor ?? "#0f3460" }}
                        />
                        {b.teamName}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Liste des blocs */}
              {assignmentBlocks.length === 0 ? (
                <p className="text-sm text-slate-400 text-center py-6">
                  Aucune affectation pour ce chantier.
                </p>
              ) : (
                <div className="space-y-3">
                  {assignmentBlocks.map((block, i) => (
                    <div
                      key={`${block.teamId}-${i}`}
                      className="p-3 rounded-lg border border-slate-100 bg-slate-50/50 space-y-2"
                    >
                      {/* En-tête du bloc */}
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="inline-block w-3 h-3 rounded-full shrink-0"
                            style={{ backgroundColor: block.teamColor ?? "#0f3460" }}
                          />
                          <span className="text-sm font-semibold text-slate-800 truncate">
                            {block.teamName}
                          </span>
                          <span className="text-xs text-slate-400 shrink-0">
                            {block.dayCount} jour{block.dayCount > 1 ? "s" : ""}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <Badge
                            variant={
                              block.status === "CONFIRMED" ? "default"
                              : block.status === "REFUSED" ? "destructive"
                              : "secondary"
                            }
                            className="text-xs"
                          >
                            {block.status === "CONFIRMED" ? "Confirmé"
                              : block.status === "REFUSED" ? "Refusé"
                              : "En attente"}
                          </Badge>
                          {isAdmin && (
                            <DeleteAssignmentBlockButton
                              worksiteId={chantier.id}
                              teamId={block.teamId}
                              teamName={block.teamName}
                              startDate={block.startDate.toISOString().split("T")[0]}
                              endDate={block.endDate.toISOString().split("T")[0]}
                              dayCount={block.dayCount}
                            />
                          )}
                        </div>
                      </div>

                      {/* Plage de dates */}
                      <div className="flex items-center gap-1.5 text-xs text-slate-500">
                        <Calendar className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                        <span>
                          {block.dayCount === 1
                            ? formatDate(block.startDate)
                            : `${formatDate(block.startDate)} → ${formatDate(block.endDate)}`}
                        </span>
                      </div>

                      {/* Membres */}
                      <div className="flex flex-wrap gap-1.5 pl-5 items-center">
                        {block.employees.map((emp) => (
                          <span
                            key={emp.id}
                            className="inline-flex items-center gap-1 bg-white border border-slate-200 text-slate-600 text-[11px] font-medium px-2 py-0.5 rounded-full"
                          >
                            {emp.firstName} {emp.lastName}
                            {isAdmin && (
                              <RemoveEmployeeFromBlockButton
                                worksiteId={chantier.id}
                                teamId={block.teamId}
                                startDate={block.startDate.toISOString().split("T")[0]}
                                endDate={block.endDate.toISOString().split("T")[0]}
                                employeeId={emp.id}
                                employeeName={`${emp.firstName} ${emp.lastName}`}
                              />
                            )}
                          </span>
                        ))}
                        {isAdmin && (
                          <AddEmployeeToBlockButton
                            worksiteId={chantier.id}
                            teamId={block.teamId}
                            startDate={block.startDate.toISOString().split("T")[0]}
                            endDate={block.endDate.toISOString().split("T")[0]}
                            currentEmployeeIds={block.employees.map((e) => e.id)}
                            allEmployees={allEmployees}
                          />
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Véhicule et chauffeur (dérivés de l'équipe affectée) */}
          {(isAdmin || isTeamLeader) && (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-sm font-semibold text-slate-700 flex items-center gap-2">
                  <Truck className="h-4 w-4" />
                  Véhicule et chauffeur
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {teamVehicles.length === 0 ? (
                  <p className="text-sm text-slate-400 text-center py-4">
                    Affectez d&apos;abord une équipe : son véhicule et son chauffeur apparaîtront ici.
                  </p>
                ) : (
                  teamVehicles.map((v) => (
                    <div key={v.teamId} className="rounded-lg border border-slate-100 p-3 text-sm space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-slate-800">{v.teamName}</span>
                        <span className="text-xs text-slate-500">
                          {v.firstDate === v.lastDate ? v.firstDate.split("-").reverse().join("/") : `${v.firstDate.split("-").reverse().join("/")} → ${v.lastDate.split("-").reverse().join("/")}`}
                          {v.upcoming ? "" : " (passé)"}
                        </span>
                      </div>
                      {v.truck ? (
                        <>
                          <p className="text-slate-700">
                            <span className="font-mono">{v.truck.matricule}</span> · {v.truck.label}
                          </p>
                          <p className="text-slate-600">
                            Chauffeur : {v.truck.chauffeurName ?? <span className="text-amber-700">aucun chauffeur sur ce véhicule</span>}
                          </p>
                          {canPlanTours && v.upcoming && (
                            <Link
                              href={worksiteTourHref({ truckId: v.truck.id, worksiteId: chantier.id, start: v.tourStart, end: v.tourEnd })}
                              className="inline-block text-sm font-medium text-blue-700 underline"
                            >
                              Créer la tournée de ce véhicule
                            </Link>
                          )}
                        </>
                      ) : (
                        <p className="flex items-start gap-1.5 text-amber-700">
                          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                          <span>Aucun véhicule affecté à cette équipe.</span>
                        </p>
                      )}
                      {!v.truck && isAdmin && (
                        <>
                          <AssignTruckToTeam teamId={v.teamId} teamName={v.teamName} trucks={assignableTrucksFor(v.teamName, fleet)} />
                          <Link href="/vehicules" className="text-xs text-slate-500 underline">Gérer les véhicules (équipe, chauffeur)</Link>
                        </>
                      )}
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          )}

          {/* Prolongations */}
          {chantier.extensions.length > 0 && (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-sm font-semibold text-slate-700">Prolongations</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-2">
                  {chantier.extensions.map((ext) => (
                    <div key={ext.id} className="text-sm py-2 border-b border-slate-50 last:border-0">
                      <p className="text-slate-700">
                        {formatDate(ext.previousEndDate)} → {formatDate(ext.newEndDate)}
                      </p>
                      {ext.reason && <p className="text-xs text-slate-400 mt-0.5">{ext.reason}</p>}
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}

          {/* Photos, Plans & Documents */}
          <DocumentsSection worksiteId={chantier.id} documents={chantier.documents} />
        </div>
      </div>
    </div>
  )
}

/** Contact de la consultation ayant créé ce chantier (première adresse utilisable), sinon null. */
async function loadConsultationRecipientSuggestion(worksiteId: string, companyId: string): Promise<string | null> {
  try {
    const draft = await prisma.worksiteImportDraft.findFirst({
      where: { createdWorksiteId: worksiteId, companyId },
      select: {
        proposedContactName: true,
        proposedContactEmail: true,
        acquisitionMessage: { select: { senderEmail: true } },
      },
    })
    if (!draft) return null
    return (
      consultationPhotoRecipients({
        contactName: draft.proposedContactName,
        contactEmail: draft.proposedContactEmail,
        senderEmail: draft.acquisitionMessage.senderEmail,
      })[0]?.email ?? null
    )
  } catch {
    // Suggestion de confort : une panne de lecture ne doit jamais casser la fiche chantier.
    return null
  }
}
