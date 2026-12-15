import type { Metadata } from "next"
import Link from "next/link"
import { redirect } from "next/navigation"
import { auth } from "@/auth"
import { prisma } from "@/lib/prisma"
import { PageBanner } from "@/components/layout/PageBanner"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ArrowLeft, BedDouble, MapPin, Phone, Plus, Search, Truck, Wifi } from "@/components/icons/icones"
import { syncHousingPlacesSafely } from "@/lib/housing/housing-place-sync"
import { simplifyText } from "@/lib/housing/housing-place-key"
import { bedsSummary } from "@/lib/housing/housing-geo"
import { HOUSING_PLACE_KIND_LABELS } from "@/lib/validations/housing-place"
import { RatingStars } from "@/components/logements/RatingStars"

export const metadata: Metadata = { title: "Carnet des logements" }

function formatDate(date: Date) {
  return new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "short", year: "numeric" }).format(date)
}

export default async function CarnetLogementsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await auth()
  if (!session?.user) redirect("/login")
  if (!["ADMIN", "SUPER_ADMIN"].includes(session.user.role)) redirect("/dashboard")
  const companyId = session.user.companyId!
  const rawQ = (await searchParams).q
  const q = typeof rawQ === "string" ? rawQ.slice(0, 100) : ""

  // Range d'abord les séjours créés depuis la dernière visite (formulaire, Booking, agent, n8n).
  await syncHousingPlacesSafely(prisma, companyId)

  const places = await prisma.housingPlace.findMany({
    where: { companyId },
    include: {
      _count: { select: { accommodations: true } },
      accommodations: {
        select: { startDate: true, team: { select: { name: true } } },
        orderBy: { startDate: "desc" },
        take: 1,
      },
    },
    orderBy: { updatedAt: "desc" },
  })

  const needle = simplifyText(q)
  const shown = needle
    ? places.filter((p) => simplifyText([p.name, p.address, p.city, p.zipCode, p.hostName].filter(Boolean).join(" ")).includes(needle))
    : places
  const rated = places.filter((p) => p.rating !== null).length

  return (
    <div className="space-y-6">
      <PageBanner
        theme="logements"
        title="Carnet des logements"
        subtitle={<>{places.length} lieu{places.length > 1 ? "x" : ""} · {rated} noté{rated > 1 ? "s" : ""}</>}
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button asChild variant="outline" size="sm">
            <Link href="/logements"><ArrowLeft className="h-4 w-4" /> Logements</Link>
          </Button>
          <Button asChild size="sm">
            <Link href="/logements/carnet/nouveau"><Plus className="h-4 w-4" /> Ajouter un logement</Link>
          </Button>
        </div>
        <form className="flex w-full items-center gap-2 sm:w-auto" role="search">
          <Input name="q" defaultValue={q} placeholder="Ville, adresse, nom…" aria-label="Rechercher dans le carnet" className="min-w-0 flex-1 sm:w-64 sm:flex-none" />
          <Button type="submit" variant="outline" size="sm"><Search className="h-4 w-4" /> Chercher</Button>
        </form>
      </div>

      <p className="text-sm text-slate-500">
        Chaque logement réservé est rangé ici automatiquement, avec l&apos;historique des équipes qui y ont dormi.
        Ouvrez une fiche pour noter le lieu et compléter les couchages, le parking ou le loueur.
      </p>

      {shown.length === 0 ? (
        <Card>
          <CardContent className="py-16 text-center">
            <BedDouble className="h-10 w-10 text-slate-200 mx-auto mb-3" />
            <p className="text-slate-400 font-medium">
              {places.length === 0 ? "Le carnet est vide pour le moment." : "Aucun logement ne correspond à cette recherche."}
            </p>
            {places.length === 0 && (
              <p className="text-slate-400 text-sm mt-1">Il se remplit tout seul à chaque logement créé.</p>
            )}
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {shown.map((p) => {
            const last = p.accommodations[0]
            return (
              <Link key={p.id} href={`/logements/carnet/${p.id}`} className="block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-lg">
                <Card className="h-full hover:shadow-sm transition-shadow">
                  <CardContent className="p-4 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-800 truncate">{p.name ?? p.address}</p>
                        <p className="flex items-start gap-1.5 text-xs text-slate-500 mt-0.5">
                          <MapPin className="h-3.5 w-3.5 shrink-0 mt-0.5 text-slate-400" />
                          <span>{p.name ? `${p.address}, ` : ""}{[p.zipCode, p.city].filter(Boolean).join(" ")}</span>
                        </p>
                      </div>
                      {p.kind !== "UNKNOWN" && <Badge variant="secondary" className="text-xs shrink-0">{HOUSING_PLACE_KIND_LABELS[p.kind]}</Badge>}
                    </div>

                    <RatingStars value={p.rating} />

                    <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-500">
                      <span>{p._count.accommodations} séjour{p._count.accommodations > 1 ? "s" : ""}</span>
                      {last && <span>Dernier : {formatDate(last.startDate)} · {last.team.name}</span>}
                      {p.beds !== null && <span><BedDouble className="inline h-3.5 w-3.5 mr-0.5 text-slate-400" />{p.beds} couchage{p.beds > 1 ? "s" : ""}</span>}
                      {bedsSummary(p.singleBeds, p.doubleBeds) && <span>{bedsSummary(p.singleBeds, p.doubleBeds)}</span>}
                      {p.nightlyPriceCents !== null && <span>{(p.nightlyPriceCents / 100).toFixed(2).replace(".", ",")} € / nuit</span>}
                      {p.truckParking && <span><Truck className="inline h-3.5 w-3.5 mr-0.5 text-slate-400" />Parking utilitaire</span>}
                      {p.wifi && <span><Wifi className="inline h-3.5 w-3.5 mr-0.5 text-slate-400" />Wi-Fi</span>}
                      {p.hostPhone && <span><Phone className="inline h-3.5 w-3.5 mr-0.5 text-slate-400" />{p.hostPhone}</span>}
                    </div>
                  </CardContent>
                </Card>
              </Link>
            )
          })}
        </div>
      )}
    </div>
  )
}
