import { PageBanner } from "@/components/layout/PageBanner"
import type { Metadata } from "next"
import { auth } from "@/auth"
import { redirect } from "next/navigation"
import { prisma } from "@/lib/prisma"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent } from "@/components/ui/card"
import { HardHat, MapPin, Clock, CalendarDays, Users, BedDouble, KeyRound, Phone } from "@/components/icons/icones"
import Link from "next/link"
import { isHrPayrollEnabled } from "@/lib/hr-hours/hr-payroll-feature-flag"
import { isHrComfortEnabled } from "@/lib/hr-hours/hr-comfort-feature-flag"
import { isHrMessagingEnabled } from "@/lib/hr-hours/hr-messaging-feature-flag"
import { isHrHoursEnabled } from "@/lib/hr-hours/hr-hours-feature-flag"
import { listMyUpcomingShifts } from "@/lib/hr-hours/hr-hours.service"
import { listMyShiftOffers } from "@/lib/hr-hours/comfort.service"
import { respondShiftOfferAction } from "@/lib/actions/hr-comfort.actions"
import { FormulaireRetour, MessageRetour, ZoneRetour } from "@/components/crm/RetourFormulaire"
import { StockFlash } from "@/components/stock/StockFlash"
import { Button } from "@/components/ui/button"
import { fmtClock, fmtMinutes, parseDay } from "@/lib/hr-hours/hr-hours.core"

export const metadata: Metadata = { title: "Mon Planning" }

const STATUS_STYLE: Record<string, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  CONFIRMED: { label: "Confirmé",   variant: "default" },
  PENDING:   { label: "En attente", variant: "secondary" },
  REFUSED:   { label: "Refusé",     variant: "destructive" },
}

function formatDay(d: Date) {
  return new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "2-digit", month: "long", year: "numeric" }).format(d)
}

function isUpcoming(d: Date) {
  const today = new Date(); today.setHours(0,0,0,0)
  return d >= today
}

export default async function MonPlanningPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await auth()
  if (!session?.user) redirect("/login")

  // Trouver l'employé lié à cet utilisateur avec son équipe et son chef
  const employee = await prisma.employee.findFirst({
    where: { userId: session.user.id, companyId: session.user.companyId! },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      active: true,
      teamMemberships: {
        where: { leftAt: null },
        select: {
          team: {
            select: {
              id: true,
              name: true,
              color: true,
              leader: { select: { firstName: true, lastName: true } },
            },
          },
        },
        take: 1,
      },
    },
  })

  if (!employee) {
    return (
      <div className="space-y-6">
        <PageBanner theme="monPlanning" title="Mon Planning" />
        <Card>
          <CardContent className="py-16 text-center">
            <CalendarDays className="h-10 w-10 text-slate-200 mx-auto mb-3" />
            <p className="text-slate-400 font-medium">Profil employé introuvable.</p>
            <p className="text-slate-400 text-sm mt-1">Contactez votre administrateur.</p>
          </CardContent>
        </Card>
      </div>
    )
  }

  // Récupérer les affectations des 30 derniers jours + 60 jours à venir
  const from = new Date(); from.setDate(from.getDate() - 30); from.setHours(0,0,0,0)
  const to   = new Date(); to.setDate(to.getDate() + 60);   to.setHours(23,59,59,999)
  const todayDate = new Date(); todayDate.setHours(0,0,0,0)

  // Logements de l'équipe à venir
  const teamId = employee.teamMemberships[0]?.team?.id
  const accommodations = teamId ? await prisma.accommodation.findMany({
    where: {
      teamId,
      companyId: session.user.companyId!,
      endDate: { gte: todayDate },
      status: { not: "CANCELLED" },
    },
    orderBy: { startDate: "asc" },
  }) : []

  const assignments = await prisma.employeeAssignment.findMany({
    where: {
      employeeId: employee.id,
      date: { gte: from, lte: to },
    },
    include: {
      assignment: {
        include: {
          worksite: { select: { id: true, name: true, address: true, dailyHours: true } },
          team:     { select: { name: true } },
        },
      },
    },
    orderBy: { date: "asc" },
  })

  // Heures RH, lot 1 : créneaux horaires publiés du salarié (seulement si le module est allumé).
  const myShifts = isHrHoursEnabled() ? await listMyUpcomingShifts(prisma, session.user.companyId!, employee.id, new Date()) : []
  // Heures RH, lot 8 : remplacements proposés à ce salarié (les siens seulement), en attente de sa réponse.
  const myOffers = isHrHoursEnabled() && isHrComfortEnabled() && employee.active ? await listMyShiftOffers(prisma, session.user.companyId!, employee.id, new Date()) : []
  const params = await searchParams
  const shiftDay = (day: string) => new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" }).format(parseDay(day) as Date)

  const upcoming = assignments.filter((a) => isUpcoming(a.date))
  const past     = assignments.filter((a) => !isUpcoming(a.date))
  const myTeam   = employee.teamMemberships[0]?.team

  return (
    <div className="space-y-6">
      <PageBanner theme="monPlanning" title="Mon Planning" subtitle={<>{employee.firstName} {employee.lastName} · {upcoming.length} affectation{upcoming.length > 1 ? "s" : ""} à venir</>} />

      {/* Heures RH, lot 5 : accès à la déclaration des disponibilités (seulement si le lot est allumé). */}
      {isHrComfortEnabled() && (
        <p className="text-sm text-slate-600">
          <a href="/mes-disponibilites" className="font-medium text-pf-primary-ink underline">Mes disponibilités</a> : indiquez les plages de la semaine où vous pouvez travailler.
        </p>
      )}
      {/* Heures RH, lot 10 : accès à « Mon contrat » (termes et documents à signer). */}
      {isHrHoursEnabled() && (
        <p className="text-sm text-slate-600">
          <a href="/mon-contrat" className="font-medium text-pf-primary-ink underline">Mon contrat</a> : relisez vos termes et signez les documents envoyés par votre responsable.
        </p>
      )}
      {isHrHoursEnabled() && isHrPayrollEnabled() && (
        <p className="text-sm text-slate-600">
          <a href="/mes-acomptes" className="font-medium text-pf-primary-ink underline">Mes acomptes</a> : demandez une avance sur votre salaire et suivez la réponse.
        </p>
      )}
      {/* Heures RH, lot 6 : accès à la messagerie interne (seulement si le lot est allumé). */}
      {isHrMessagingEnabled() && (
        <p className="text-sm text-slate-600">
          <a href="/messagerie" className="font-medium text-pf-primary-ink underline">Messagerie</a> : écrivez à un collègue ou à votre responsable.
        </p>
      )}

      {/* Heures RH, lot 8 : remplacements qui me sont proposés. */}
      {(myOffers.length > 0 || typeof params.ok === "string") && (
        <div>
        <ZoneRetour rendu={Date.now()}>
        <section className="space-y-3" aria-label="Remplacements proposés">
          <MessageRetour><StockFlash params={params} /></MessageRetour>
          {myOffers.length > 0 && (
            <>
              <h2 className="text-sm font-semibold text-slate-700 flex items-center gap-2">
                <Clock className="h-4 w-4 text-pf-primary-ink" />
                Remplacements proposés
              </h2>
              <p className="text-xs text-slate-500">Votre responsable vous propose de reprendre ces créneaux. Rien ne change dans vos horaires tant que vous n&apos;avez pas accepté.</p>
              <ul className="space-y-2">
                {myOffers.map((o) => (
                  <li key={o.id}>
                    <Card className="border-l-4 border-l-sky-500">
                      <CardContent className="p-4 flex flex-wrap items-center justify-between gap-3">
                        <div className="space-y-1 min-w-0">
                          <p className="text-xs text-slate-500 font-medium capitalize">{shiftDay(o.day)}</p>
                          <p className="font-semibold text-slate-800 text-sm">{fmtClock(o.startMinute)} – {fmtClock(o.endMinute)}{o.endsNextDay ? " (lendemain)" : ""}</p>
                          <p className="text-xs text-slate-500 break-words">{fmtMinutes(o.workMinutes, "0h00")} de travail{o.position ? ` · ${o.position}` : ""}</p>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <FormulaireRetour action={respondShiftOfferAction}>
                            <input type="hidden" name="offerId" value={o.id} /><input type="hidden" name="answer" value="decline" />
                            <Button type="submit" size="sm" variant="outline" aria-label={`Refuser le créneau du ${shiftDay(o.day)}`}>Refuser</Button>
                          </FormulaireRetour>
                          <FormulaireRetour action={respondShiftOfferAction}>
                            <input type="hidden" name="offerId" value={o.id} /><input type="hidden" name="answer" value="accept" />
                            <Button type="submit" size="sm" aria-label={`Accepter le créneau du ${shiftDay(o.day)}`}>Accepter</Button>
                          </FormulaireRetour>
                        </div>
                      </CardContent>
                    </Card>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
        </ZoneRetour>
        </div>
      )}

      {/* Heures RH, lot 1 : mes horaires publiés. */}
      {isHrHoursEnabled() && (
        <section className="space-y-3" aria-labelledby="mes-horaires">
          <h2 id="mes-horaires" className="text-sm font-semibold text-slate-700 flex items-center gap-2">
            <Clock className="h-4 w-4 text-pf-primary-ink" />
            Mes horaires
          </h2>
          {myShifts.length === 0 ? (
            <Card>
              <CardContent className="py-8 text-center">
                <p className="text-slate-500 text-sm">Aucun horaire publié pour les 4 semaines à venir.</p>
              </CardContent>
            </Card>
          ) : (
            <ul className="space-y-2">
              {myShifts.map((s) => (
                <li key={s.id}>
                  <Card className="border-l-4 border-l-pf-primary">
                    <CardContent className="p-4 flex items-start justify-between gap-4">
                      <div className="space-y-1 min-w-0">
                        <p className="text-xs text-slate-500 font-medium capitalize">{shiftDay(s.day)}</p>
                        <p className="font-semibold text-slate-800 text-sm">
                          {fmtClock(s.startMinute)} – {fmtClock(s.endMinute)}{s.endsNextDay ? " (lendemain)" : ""}
                        </p>
                        <p className="text-xs text-slate-500 break-words">
                          {fmtMinutes(s.workMinutes, "0h00")} de travail{s.breakMinutes > 0 ? ` · pause ${s.breakMinutes} min` : ""}{s.position ? ` · ${s.position}` : ""}
                        </p>
                        {s.note && <p className="text-xs text-slate-500 break-words">{s.note}</p>}
                      </div>
                      {s.toReplace && <Badge variant="secondary" className="shrink-0 text-xs">À remplacer</Badge>}
                    </CardContent>
                  </Card>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* Mon équipe & chef d'équipe */}
      {myTeam && (
        <Card>
          <CardContent className="p-4 flex items-center gap-4">
            <div
              className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
              style={{ backgroundColor: myTeam.color ?? "#0f3460" }}
            >
              <Users className="h-5 w-5 text-white" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-slate-800">{myTeam.name}</p>
              <p className="text-xs text-slate-500">
                Chef d&apos;équipe : <span className="font-medium text-slate-700">{myTeam.leader.firstName} {myTeam.leader.lastName}</span>
              </p>
            </div>
            <Link
              href="/chantiers"
              className="text-xs text-pf-primary-ink hover:underline font-medium shrink-0"
            >
              Mes chantiers →
            </Link>
          </CardContent>
        </Card>
      )}

      {/* Logements */}
      {accommodations.length > 0 && (
        <div className="space-y-3">
          <h2 className="text-sm font-semibold text-slate-700 flex items-center gap-2">
            <BedDouble className="h-4 w-4 text-pf-primary-ink" />
            Mon logement
          </h2>
          {accommodations.map((acc) => {
            const fmtDate = (d: Date) =>
              new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "long", year: "numeric" }).format(d)
            const isActive = todayDate >= new Date(acc.startDate) && todayDate <= new Date(acc.endDate)
            return (
              <Card key={acc.id} className="border-l-4" style={{ borderLeftColor: "#0f3460" }}>
                <CardContent className="p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <BedDouble className="h-4 w-4 text-pf-primary-ink" />
                      <span className="text-sm font-semibold text-slate-800">
                        {isActive ? "Hébergement en cours" : "Hébergement à venir"}
                      </span>
                    </div>
                    <Badge variant={isActive ? "default" : "secondary"} className="text-xs shrink-0">
                      {isActive ? "En cours" : "À venir"}
                    </Badge>
                  </div>
                  <p className="text-xs text-slate-500 font-medium">
                    {fmtDate(acc.startDate)} → {fmtDate(acc.endDate)}
                  </p>
                  <div className="flex items-start gap-1.5 text-xs text-slate-600">
                    <MapPin className="h-3.5 w-3.5 shrink-0 mt-0.5 text-slate-400" />
                    <span>{acc.address}{acc.city ? `, ${acc.city}` : ""}{acc.zipCode ? ` ${acc.zipCode}` : ""}</span>
                  </div>
                  {acc.doorCode && (
                    <div className="flex items-center gap-1.5 text-xs text-slate-600">
                      <KeyRound className="h-3.5 w-3.5 text-slate-400" />
                      Code porte : <strong>{acc.doorCode}</strong>
                    </div>
                  )}
                  {acc.contactPhone && (
                    <div className="flex items-center gap-1.5 text-xs text-slate-600">
                      <Phone className="h-3.5 w-3.5 text-slate-400" />
                      {acc.contactName ? `${acc.contactName} · ` : ""}{acc.contactPhone}
                    </div>
                  )}
                  {acc.notes && (
                    <p className="text-xs text-slate-400 italic">{acc.notes}</p>
                  )}
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}

      {/* À venir */}
      <div className="space-y-3">
        <h2 className="text-sm font-semibold text-slate-700 ">À venir</h2>
        {upcoming.length === 0 ? (
          <Card>
            <CardContent className="py-12 text-center">
              <CalendarDays className="h-8 w-8 text-slate-200 mx-auto mb-2" />
              <p className="text-slate-400 text-sm">Aucune affectation prévue.</p>
            </CardContent>
          </Card>
        ) : (
          upcoming.map((ea) => {
            const a  = ea.assignment
            const st = STATUS_STYLE[a.status] ?? { label: a.status, variant: "secondary" as const }
            return (
              <Card key={ea.id} className="border-l-4 border-l-pf-primary">
                <CardContent className="p-4 flex items-start justify-between gap-4">
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2">
                      <HardHat className="h-4 w-4 text-pf-primary-ink" />
                      <p className="font-semibold text-slate-800 text-sm">{a.worksite.name}</p>
                    </div>
                    <p className="text-xs text-slate-500 font-medium capitalize">{formatDay(ea.date)}</p>
                    {a.worksite.address && (
                      <div className="flex items-center gap-1.5 text-xs text-slate-500">
                        <MapPin className="h-3.5 w-3.5 shrink-0" />
                        {a.worksite.address}
                      </div>
                    )}
                    <div className="flex items-center gap-1.5 text-xs text-slate-500">
                      <Clock className="h-3.5 w-3.5 shrink-0" />
                      {a.worksite.dailyHours}h · Équipe : {a.team.name}
                    </div>
                  </div>
                  <Badge variant={st.variant} className="shrink-0 text-xs">{st.label}</Badge>
                </CardContent>
              </Card>
            )
          })
        )}
      </div>

      {/* Passé */}
      {past.length > 0 && (
        <div className="space-y-3">
          <h2 className="text-sm font-semibold text-slate-400 ">Passé</h2>
          {past.reverse().map((ea) => {
            const a  = ea.assignment
            const st = STATUS_STYLE[a.status] ?? { label: a.status, variant: "secondary" as const }
            return (
              <Card key={ea.id} className="opacity-60">
                <CardContent className="p-4 flex items-start justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <HardHat className="h-4 w-4 text-slate-400" />
                      <p className="font-medium text-slate-600 text-sm">{a.worksite.name}</p>
                    </div>
                    <p className="text-xs text-slate-400 capitalize">{formatDay(ea.date)}</p>
                    <p className="text-xs text-slate-400">Équipe : {a.team.name}</p>
                  </div>
                  <Badge variant={st.variant} className="shrink-0 text-xs">{st.label}</Badge>
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}
    </div>
  )
}
