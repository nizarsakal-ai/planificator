import type { Metadata } from "next"
import Link from "next/link"
import { notFound, redirect } from "next/navigation"
import { auth } from "@/auth"
import { prisma } from "@/lib/prisma"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { ArrowLeft, BedDouble, CalendarDays, HardHat, MapPin, Wallet } from "@/components/icons/icones"
import { NouveauLogementDialog } from "@/components/logements/NouveauLogementDialog"
import { stayPrefillForPlace } from "@/lib/housing/housing-prefill"
import { formatCents, paidPriceSummary, stayNights } from "@/lib/housing/housing-costs"
import { HousingPlaceForm } from "@/components/logements/HousingPlaceForm"
import { RatingStars } from "@/components/logements/RatingStars"

export const metadata: Metadata = { title: "Fiche logement" }

function formatDate(date: Date) {
  return new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "long", year: "numeric" }).format(date)
}

export default async function HousingPlacePage({ params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session?.user) redirect("/login")
  if (!["ADMIN", "SUPER_ADMIN"].includes(session.user.role)) redirect("/dashboard")
  const companyId = session.user.companyId!
  const { id } = await params

  const [place, suppliers, teams] = await Promise.all([
    prisma.housingPlace.findFirst({
      where: { id, companyId },
      include: {
        accommodations: {
          select: { id: true, startDate: true, endDate: true, status: true, totalPriceCents: true, teamId: true, team: { select: { name: true, color: true } } },
          orderBy: { startDate: "desc" },
        },
      },
    }),
    prisma.supplier.findMany({
      where: { companyId, active: true },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    prisma.team.findMany({
      where: { companyId, active: true },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
  ])
  if (!place) notFound()

  // Chantiers sur lesquels l'équipe travaillait pendant chaque séjour (déduits du planning).
  const assignments = place.accommodations.length
    ? await prisma.assignment.findMany({
        where: {
          OR: place.accommodations.map((s) => ({ teamId: s.teamId, date: { gte: s.startDate, lte: s.endDate } })),
          worksite: { companyId },
        },
        select: { teamId: true, date: true, worksite: { select: { id: true, name: true, client: { select: { name: true } } } } },
      })
    : []
  const worksitesForStay = (s: (typeof place.accommodations)[number]) => {
    const seen = new Map<string, { id: string; name: string; client: string | null }>()
    for (const a of assignments) {
      if (a.teamId === s.teamId && a.date >= s.startDate && a.date <= s.endDate) {
        seen.set(a.worksite.id, { id: a.worksite.id, name: a.worksite.name, client: a.worksite.client?.name ?? null })
      }
    }
    return [...seen.values()]
  }

  const paid = paidPriceSummary(
    place.accommodations.map((s) => ({ startDate: s.startDate, endDate: s.endDate, cancelled: s.status === "CANCELLED", totalPriceCents: s.totalPriceCents })),
  )

  return (
    <div className="space-y-6">
      <Button asChild variant="outline" size="sm">
        <Link href="/logements/carnet"><ArrowLeft className="h-4 w-4" /> Carnet des logements</Link>
      </Button>

      <div className="space-y-1">
        <h1 className="text-2xl font-bold text-slate-800">{place.name ?? place.address}</h1>
        <p className="flex items-start gap-1.5 text-sm text-slate-500">
          <MapPin className="h-4 w-4 shrink-0 mt-0.5 text-slate-400" />
          {place.address}{place.zipCode || place.city ? `, ${[place.zipCode, place.city].filter(Boolean).join(" ")}` : ""}
        </p>
        <RatingStars value={place.rating} />
        {teams.length > 0 && (
          <div className="pt-2">
            <NouveauLogementDialog
              teams={teams}
              prefill={stayPrefillForPlace(place)}
              trigger={
                <Button className="bg-pf-primary hover:bg-pf-primary/90 gap-1.5">
                  <BedDouble className="h-4 w-4" />
                  Réserver ici
                </Button>
              }
            />
          </div>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card>
          <CardHeader><CardTitle className="text-base">Fiche du logement</CardTitle></CardHeader>
          <CardContent>
            <HousingPlaceForm
              place={{
                id: place.id,
                name: place.name,
                kind: place.kind,
                address: place.address,
                city: place.city,
                zipCode: place.zipCode,
                beds: place.beds,
                bedrooms: place.bedrooms,
                singleBeds: place.singleBeds,
                doubleBeds: place.doubleBeds,
                truckParking: place.truckParking,
                kitchen: place.kitchen,
                wifi: place.wifi,
                nightlyPriceCents: place.nightlyPriceCents,
                bookingUrl: place.bookingUrl,
                hostName: place.hostName,
                hostPhone: place.hostPhone,
                hostEmail: place.hostEmail,
                supplierId: place.supplierId,
                rating: place.rating,
                ratingComment: place.ratingComment,
                notes: place.notes,
              }}
              suppliers={suppliers}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-base">Historique des séjours ({place.accommodations.length})</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            {place.accommodations.length === 0 && <p className="text-sm text-slate-400">Aucun séjour rattaché.</p>}
            {paid && (
              <div className="rounded-lg bg-slate-50 px-3 py-2 text-sm">
                <p className="flex items-center gap-1.5 font-semibold text-slate-700">
                  <Wallet className="h-4 w-4 text-slate-400" />
                  <span className="tabular-nums">{formatCents(paid.perNightCents)}</span> / nuit payés en moyenne
                </p>
                <p className="mt-0.5 text-xs text-slate-500">
                  <span className="tabular-nums">{formatCents(paid.totalCents)}</span> pour {paid.nights} nuit{paid.nights > 1 ? "s" : ""} · {paid.stays} séjour{paid.stays > 1 ? "s" : ""} avec prix
                </p>
              </div>
            )}
            {place.accommodations.map((s) => {
              const worksites = worksitesForStay(s)
              return (
                <div key={s.id} className="border-l-4 pl-3 py-1 space-y-1" style={{ borderColor: s.team.color ?? "#0f3460" }}>
                  <p className="text-sm font-semibold text-slate-700">
                    {s.team.name}
                    {s.status === "CANCELLED" && <span className="ml-2 text-xs font-normal text-red-500">annulé</span>}
                  </p>
                  <p className="flex items-center gap-1.5 text-xs text-slate-500">
                    <CalendarDays className="h-3.5 w-3.5" /> {formatDate(s.startDate)} → {formatDate(s.endDate)}
                  </p>
                  {s.status !== "CANCELLED" && (
                    <p className="flex items-center gap-1.5 text-xs text-slate-500">
                      <Wallet className="h-3.5 w-3.5 text-slate-400" />
                      {s.totalPriceCents != null ? (
                        <span className="tabular-nums">
                          {formatCents(s.totalPriceCents)} · {formatCents(Math.round(s.totalPriceCents / stayNights(s.startDate, s.endDate)))}/nuit
                        </span>
                      ) : (
                        <span className="text-slate-400">Prix non saisi</span>
                      )}
                    </p>
                  )}
                  {worksites.map((w) => (
                    <p key={w.id} className="flex items-center gap-1.5 text-xs text-slate-500">
                      <HardHat className="h-3.5 w-3.5 text-slate-400" />
                      <Link href={`/chantiers/${w.id}`} className="hover:underline">{w.name}</Link>
                      {w.client && <span className="text-slate-400">· {w.client}</span>}
                    </p>
                  ))}
                </div>
              )
            })}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
