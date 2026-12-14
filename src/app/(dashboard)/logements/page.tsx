import { PageBanner } from "@/components/layout/PageBanner"
import type { Metadata } from "next"
import { auth } from "@/auth"
import { redirect } from "next/navigation"
import { prisma } from "@/lib/prisma"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { BedDouble, HardHat, MapPin, KeyRound, Phone, User, CalendarDays, FileText, Receipt, Wallet } from "@/components/icons/icones"
import { NouveauLogementDialog } from "@/components/logements/NouveauLogementDialog"
import { LogementDeleteButton } from "@/components/logements/LogementDeleteButton"
import { PendingBookingsBanner } from "@/components/logements/PendingBookingsBanner"
import { toBookingUiEmailPreview } from "@/lib/booking/booking-pending-merge"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { syncHousingPlacesSafely } from "@/lib/housing/housing-place-sync"
import { fillBookingCostsSafely } from "@/lib/housing/housing-costs-fill"
import { HousingNeedsAlert } from "@/components/logements/HousingNeedsAlert"
import { HousingTimeline } from "@/components/logements/HousingTimeline"
import { HousingStaysToCheck } from "@/components/logements/HousingStaysToCheck"
import { HousingPlacesToRate } from "@/components/logements/HousingPlacesToRate"
import { placesToRate } from "@/lib/housing/housing-to-rate"
import { loadHousingNeeds, type HousingNeedsResult } from "@/lib/housing/housing-needs"
import { housingGeocoder } from "@/lib/housing/housing-geocode"
import { HousingCostsPanel } from "@/components/logements/HousingCostsPanel"
import { HousingCostByWorksite } from "@/components/logements/HousingCostByWorksite"
import { loadHousingCostByWorksite, type HousingCostByWorksite as CostByWorksiteData } from "@/lib/housing/housing-cost-by-worksite"
import { LogementCostDialog } from "@/components/logements/LogementCostDialog"
import { dayKey, formatCents, stayNights, summarizeHousingCosts } from "@/lib/housing/housing-costs"
import { groupStaysForList, worksitesForStays, type StayWorksite } from "@/lib/housing/housing-list"

export const metadata: Metadata = { title: "Logements" }

const statusConfig = {
  UPCOMING:  { label: "À venir",   variant: "secondary" as const, color: "text-blue-600" },
  ACTIVE:    { label: "En cours",  variant: "default"   as const, color: "text-green-600" },
  COMPLETED: { label: "Terminé",   variant: "secondary" as const, color: "text-slate-400" },
  CANCELLED: { label: "Annulé",    variant: "destructive" as const, color: "text-red-500" },
}

function formatDate(date: Date) {
  return new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "long", year: "numeric" }).format(date)
}

export default async function LogementsPage() {
  const session = await auth()
  if (!session?.user) redirect("/login")
  if (!["ADMIN", "SUPER_ADMIN"].includes(session.user.role)) redirect("/dashboard")

  const today = new Date()
  today.setHours(0, 0, 0, 0)

  // Range dans le carnet les séjours créés depuis la dernière visite (Booking, agent, n8n compris).
  await syncHousingPlacesSafely(prisma, session.user.companyId!)
  // Prix et annulation gratuite lus dans les confirmations Booking déjà reçues (séjours encore vides seulement).
  await fillBookingCostsSafely(prisma, session.user.companyId!)

  // Équipes qui travaillent loin dans les deux semaines sans séjour réservé (jamais bloquant pour la page).
  const emptyNeeds: HousingNeedsResult = { needs: [], unlocatedWorksites: 0, depotKnown: false, timeline: { dates: [], rows: [] }, staysToCheck: [] }
  const needsPromise = loadHousingNeeds(prisma, session.user.companyId!, today, housingGeocoder).catch((err) => {
    console.error("[logements] besoins de logement", err instanceof Error ? err.name : "Error")
    return emptyNeeds
  })

  // Coût des logements par chantier (jamais bloquant pour la page).
  const costByWorksitePromise = loadHousingCostByWorksite(prisma, session.user.companyId!, today).catch((err): CostByWorksiteData => {
    console.error("[logements] coût par chantier", err instanceof Error ? err.name : "Error")
    return { months: [], rows: [], staysWithoutPrice: 0, unassigned: [] }
  })

  const [accommodations, teams, pendingAccommodations, housingNeeds, costByWorksite] = await Promise.all([
    prisma.accommodation.findMany({
      where: { companyId: session.user.companyId! },
      include: {
        team: { select: { name: true, color: true } },
        housingPlace: { select: { id: true, name: true, address: true, city: true, rating: true } },
      },
      orderBy: { startDate: "asc" },
    }),
    prisma.team.findMany({
      where: { companyId: session.user.companyId!, active: true },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    prisma.pendingAccommodation.findMany({
      where: { companyId: session.user.companyId!, status: "PENDING" },
      select: {
        id: true,
        propertyName: true,
        address: true,
        city: true,
        zipCode: true,
        startDate: true,
        endDate: true,
        doorCode: true,
        contactName: true,
        contactPhone: true,
        notes: true,
        createdAt: true,
        gmailMessageId: true,
        rawEmailSnippet: true,
      },
      orderBy: { createdAt: "desc" },
    }),
    needsPromise,
    costByWorksitePromise,
  ])

  const pendingsForUi = pendingAccommodations.map((p) => ({
    id: p.id,
    propertyName: p.propertyName,
    address: p.address,
    city: p.city,
    zipCode: p.zipCode,
    startDate: p.startDate,
    endDate: p.endDate,
    doorCode: p.doorCode,
    contactName: p.contactName,
    contactPhone: p.contactPhone,
    notes: p.notes,
    createdAt: p.createdAt,
    gmailMessageId: p.gmailMessageId,
    /** Aperçu borné — jamais le corps complet (rawEmailSnippet serveur). */
    emailPreview: toBookingUiEmailPreview(p.rawEmailSnippet),
  }))

  // Auto-update statuses for display (without DB write)
  const enriched = accommodations.map((acc) => {
    const start = new Date(acc.startDate)
    const end   = new Date(acc.endDate)
    let status = acc.status
    if (status !== "CANCELLED") {
      if (today > end)          status = "COMPLETED"
      else if (today >= start)  status = "ACTIVE"
      else                      status = "UPCOMING"
    }
    return { ...acc, statusDisplay: status }
  })

  const upcoming  = enriched.filter((a) => a.statusDisplay === "UPCOMING").length
  const active    = enriched.filter((a) => a.statusDisplay === "ACTIVE").length
  const completed = enriched.filter((a) => a.statusDisplay === "COMPLETED").length

  const costSummary = summarizeHousingCosts(
    enriched.map((a) => ({
      id: a.id,
      teamName: a.team.name,
      label: a.city || a.address,
      startDate: a.startDate,
      endDate: a.endDate,
      cancelled: a.statusDisplay === "CANCELLED",
      totalPriceCents: a.totalPriceCents,
      freeCancellationUntil: a.freeCancellationUntil,
    })),
    today,
  )

  const grouped = groupStaysForList(enriched)

  // Chantier(s) servi(s) par chaque séjour, d'après le planning (jamais bloquant pour la page).
  let stayWorksites = new Map<string, StayWorksite[]>()
  if (accommodations.length > 0) {
    try {
      const iso = (d: Date) => d.toISOString().slice(0, 10)
      const from = new Date(Math.min(...accommodations.map((a) => a.startDate.getTime())))
      const to = new Date(Math.max(...accommodations.map((a) => a.endDate.getTime())))
      const days = await prisma.assignment.findMany({
        where: {
          teamId: { in: [...new Set(accommodations.map((a) => a.teamId))] },
          team: { companyId: session.user.companyId! },
          date: { gte: from, lte: to },
          status: { not: "REFUSED" },
        },
        select: { teamId: true, date: true, worksiteId: true, worksite: { select: { name: true } } },
      })
      stayWorksites = worksitesForStays(
        accommodations.map((a) => ({ id: a.id, teamId: a.teamId, start: iso(a.startDate), end: iso(a.endDate) })),
        days.map((d) => ({ teamId: d.teamId, date: iso(d.date), worksiteId: d.worksiteId, worksiteName: d.worksite.name })),
      )
    } catch (err) {
      console.error("[logements] chantiers des séjours", err instanceof Error ? err.name : "Error")
    }
  }

  const renderStay = (acc: (typeof enriched)[number]) => {
    const cfg = statusConfig[acc.statusDisplay as keyof typeof statusConfig] ?? statusConfig.UPCOMING
    return (
      <Card key={acc.id} className="overflow-hidden hover:shadow-sm transition-shadow">
        <div className="h-1 w-full" style={{ backgroundColor: acc.team.color ?? "#0f3460" }} />
        <CardContent className="p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              {/* Icône */}
              <div
                className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
                style={{ backgroundColor: `${acc.team.color ?? "#0f3460"}15` }}
              >
                <BedDouble className="h-5 w-5" style={{ color: acc.team.color ?? "#0f3460" }} />
              </div>

              <div className="min-w-0 space-y-1.5">
                {/* Équipe + dates */}
                <div className="flex items-center gap-2 flex-wrap">
                  <span
                    className="font-semibold text-slate-800"
                    style={{ color: acc.team.color ?? "#0f3460" }}
                  >
                    {acc.team.name}
                  </span>
                  <Badge variant={cfg.variant} className="text-xs">{cfg.label}</Badge>
                </div>

                <div className="flex items-center gap-1.5 text-xs text-slate-500">
                  <CalendarDays className="h-3.5 w-3.5 shrink-0" />
                  {formatDate(acc.startDate)} → {formatDate(acc.endDate)}
                </div>

                {/* Chantier(s) servi(s), d'après le planning */}
                {acc.statusDisplay !== "CANCELLED" && stayWorksites.has(acc.id) && (
                  (stayWorksites.get(acc.id) ?? []).length > 0 ? (
                    <div className="flex items-start gap-1.5 text-xs text-slate-600">
                      <HardHat className="h-3.5 w-3.5 shrink-0 mt-0.5 text-slate-400" />
                      <span>
                        {(stayWorksites.get(acc.id) ?? []).map((w, i) => (
                          <span key={w.id}>
                            {i > 0 && " · "}
                            <Link href={`/chantiers/${w.id}`} className="hover:underline">{w.name}</Link>
                            {(stayWorksites.get(acc.id) ?? []).length > 1 && (
                              <span className="text-slate-400"> ({w.nights} nuit{w.nights > 1 ? "s" : ""})</span>
                            )}
                          </span>
                        ))}
                      </span>
                    </div>
                  ) : (acc.statusDisplay === "UPCOMING" || acc.statusDisplay === "ACTIVE") && (
                    <div className="flex items-center gap-1.5 text-xs text-amber-700">
                      <HardHat className="h-3.5 w-3.5 shrink-0" />
                      Aucun chantier prévu au planning ces nuits-là
                    </div>
                  )
                )}

                {/* Adresse */}
                <div className="flex items-start gap-1.5 text-xs text-slate-600">
                  <MapPin className="h-3.5 w-3.5 shrink-0 mt-0.5 text-slate-400" />
                  <span>{acc.address}{acc.city ? `, ${acc.city}` : ""}{acc.zipCode ? ` ${acc.zipCode}` : ""}</span>
                </div>

                {/* Infos accès */}
                <div className="flex flex-wrap gap-3">
                  {acc.bookingReference && (
                    <div className="flex items-center gap-1 text-xs text-slate-500" title="Numéro de réservation Booking">
                      <Receipt className="h-3.5 w-3.5 text-slate-400" />
                      Booking n° <span className="tabular-nums select-all">{acc.bookingReference}</span>
                    </div>
                  )}
                  {acc.totalPriceCents != null && (
                    <div className="flex items-center gap-1 text-xs text-slate-500" title="Prix total du séjour">
                      <Wallet className="h-3.5 w-3.5 text-slate-400" />
                      <span className="tabular-nums">
                        {formatCents(acc.totalPriceCents)} · {formatCents(Math.round(acc.totalPriceCents / stayNights(acc.startDate, acc.endDate)))}/nuit
                      </span>
                    </div>
                  )}
                  {acc.freeCancellationUntil && acc.statusDisplay === "UPCOMING" && (
                    <div className="flex items-center gap-1 text-xs text-slate-500">
                      <CalendarDays className="h-3.5 w-3.5 text-slate-400" />
                      Annulation gratuite jusqu&apos;au {formatDate(acc.freeCancellationUntil)}
                    </div>
                  )}
                  {acc.doorCode && (
                    <div className="flex items-center gap-1 text-xs text-slate-500">
                      <KeyRound className="h-3.5 w-3.5 text-slate-400" />
                      {acc.doorCode}
                    </div>
                  )}
                  {acc.contactPhone && (
                    <div className="flex items-center gap-1 text-xs text-slate-500">
                      <Phone className="h-3.5 w-3.5 text-slate-400" />
                      {acc.contactName ? `${acc.contactName} · ` : ""}{acc.contactPhone}
                    </div>
                  )}
                  {acc.contactName && !acc.contactPhone && (
                    <div className="flex items-center gap-1 text-xs text-slate-500">
                      <User className="h-3.5 w-3.5 text-slate-400" />
                      {acc.contactName}
                    </div>
                  )}
                </div>

                {/* Notes */}
                {acc.notes && (
                  <div className="flex items-start gap-1.5 text-xs text-slate-400">
                    <FileText className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                    <span className="italic">{acc.notes}</span>
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <LogementCostDialog
                id={acc.id}
                teamName={acc.team.name}
                totalPriceCents={acc.totalPriceCents}
                freeCancellationUntil={acc.freeCancellationUntil ? dayKey(acc.freeCancellationUntil) : null}
                startDate={dayKey(acc.startDate)}
              />
              <LogementDeleteButton id={acc.id} />
            </div>
          </div>
        </CardContent>
      </Card>
    )
  }

  return (
    <div className="space-y-6">
      {/* En-tête */}
      <PageBanner theme="logements" title="Logements" subtitle={<>{upcoming} à venir · {active} en cours · {completed} terminé{completed > 1 ? "s" : ""}</>} />
      <div className="flex items-center justify-end gap-2">
        <Button asChild variant="outline">
          <Link href="/logements/carnet"><BedDouble className="h-4 w-4" /> Carnet des logements</Link>
        </Button>
        <NouveauLogementDialog teams={teams} />
      </div>

      {/* Réservations Booking.com en attente */}
      {pendingsForUi.length > 0 && (
        <PendingBookingsBanner pendings={pendingsForUi} teams={teams} />
      )}

      {/* Équipes sans logement */}
      <HousingNeedsAlert result={housingNeeds} teams={teams} />

      {/* Séjours qui ne servent peut-être plus */}
      <HousingStaysToCheck stays={housingNeeds.staysToCheck} />

      {/* Lieux du carnet où une équipe vient de dormir, sans note */}
      <HousingPlacesToRate places={placesToRate(accommodations, today)} />

      {/* Frise des deux semaines */}
      <HousingTimeline timeline={housingNeeds.timeline} />

      {/* Coûts et annulations */}
      <HousingCostsPanel summary={costSummary} />
      <HousingCostByWorksite data={costByWorksite} />

      {/* KPI */}
      <div className="grid grid-cols-3 gap-4">
        {[
          { label: "À venir",  count: upcoming,  color: "text-blue-600",  bg: "bg-blue-50"  },
          { label: "En cours", count: active,    color: "text-green-600", bg: "bg-green-50" },
          { label: "Terminés", count: completed, color: "text-slate-500", bg: "bg-slate-50" },
        ].map((kpi) => (
          <Card key={kpi.label}>
            <CardContent className="p-4 text-center">
              <p className={`text-2xl font-bold ${kpi.color}`}>{kpi.count}</p>
              <p className="text-xs text-slate-500 mt-1">{kpi.label}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Liste */}
      {enriched.length === 0 ? (
        <Card>
          <CardContent className="py-16 text-center">
            <BedDouble className="h-10 w-10 text-slate-200 mx-auto mb-3" />
            <p className="text-slate-400 font-medium">Aucun logement pour le moment.</p>
            <p className="text-slate-400 text-sm mt-1">
              Cliquez sur &quot;Nouveau logement&quot; pour en créer un.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-6">
          {grouped.active.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-sm font-semibold text-green-700">En cours · {grouped.active.length}</h2>
              {grouped.active.map(renderStay)}
            </section>
          )}
          {grouped.upcoming.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-sm font-semibold text-blue-700">À venir · {grouped.upcoming.length}</h2>
              {grouped.upcoming.map(renderStay)}
            </section>
          )}
          {grouped.active.length === 0 && grouped.upcoming.length === 0 && (
            <p className="text-sm text-slate-500">Aucun séjour en cours ni à venir.</p>
          )}
          {grouped.past.length > 0 && (
            <details className="group space-y-3">
              <summary className="cursor-pointer select-none text-sm font-semibold text-slate-500 hover:text-slate-700">
                Terminés et annulés · {grouped.past.length}
                <span className="ml-2 font-normal text-slate-400 group-open:hidden">(cliquer pour afficher)</span>
              </summary>
              <div className="space-y-3 pt-3">{grouped.past.map(renderStay)}</div>
            </details>
          )}
        </div>
      )}
    </div>
  )
}
