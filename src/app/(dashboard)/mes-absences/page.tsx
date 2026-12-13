import { PageBanner } from "@/components/layout/PageBanner"
import type { Metadata } from "next"
import { auth } from "@/auth"
import { redirect } from "next/navigation"
import { prisma } from "@/lib/prisma"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { CalendarOff } from "@/components/icons/icones"
import { DemanderAbsenceDialog } from "@/components/absences/DemanderAbsenceDialog"
import { isHrLeaveEnabled } from "@/lib/hr-hours/hr-leave-feature-flag"
import { isHrPayrollEnabled } from "@/lib/hr-hours/hr-payroll-feature-flag"
import { isHrHoursEnabled } from "@/lib/hr-hours/hr-hours-feature-flag"
import { isHrComfortEnabled } from "@/lib/hr-hours/hr-comfort-feature-flag"
import { isHrMessagingEnabled } from "@/lib/hr-hours/hr-messaging-feature-flag"
import { getEmployeeBalances, openExtraAbsenceTypes } from "@/lib/hr-hours/leave.service"
import { companyTimeZone } from "@/lib/hr-hours/hr-hours.service"
import { localParts, parseDay } from "@/lib/hr-hours/hr-hours.core"
import { LEAVE_KIND_LABEL, fmtDays } from "@/lib/hr-hours/leave.core"
import { serverNow } from "@/lib/billing/clock"

export const metadata: Metadata = { title: "Mes absences" }

const TYPE_LABELS: Record<string, string> = {
  VACATION: "Congé payé",
  SICK:     "Maladie",
  UNPAID:   "Congé sans solde",
  TRAINING: "Formation",
  OTHER:    "Autre",
  RTT:      "RTT",
  COMP_REST: "Repos compensateur",
}

const STATUS_STYLE: Record<string, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  PENDING:  { label: "En attente", variant: "secondary" },
  APPROVED: { label: "Approuvé",   variant: "default" },
  REJECTED: { label: "Refusé",     variant: "destructive" },
}

function formatDate(d: Date) {
  return new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "short", year: "numeric" }).format(d)
}
function diffDays(start: Date, end: Date) {
  return Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1
}

export default async function MesAbsencesPage() {
  const session = await auth()
  if (!session?.user) redirect("/login")

  // ADMIN → redirect vers la vue complète
  if (["ADMIN", "SUPER_ADMIN"].includes(session.user.role)) redirect("/absences")

  const employee = await prisma.employee.findFirst({
    where: { userId: session.user.id, companyId: session.user.companyId! },
  })
  if (!employee) redirect("/dashboard")

  const absences = await prisma.absence.findMany({
    where: { employeeId: employee.id },
    orderBy: { startDate: "desc" },
  })

  // Heures RH, lot 2 : soldes du salarié connecté (les siens seulement), si le lot est allumé.
  const leaveOn = isHrLeaveEnabled()
  const extraTypes = leaveOn ? await openExtraAbsenceTypes(prisma, employee.companyId) : []
  const balances = leaveOn
    ? await getEmployeeBalances(prisma, employee.companyId, employee.id, parseDay(localParts(serverNow(), await companyTimeZone(prisma, employee.companyId)).day) as Date)
    : []

  const pending  = absences.filter((a) => a.status === "PENDING").length
  const approved = absences.filter((a) => a.status === "APPROVED").length

  return (
    <div className="space-y-6">
      <PageBanner theme="mesAbsences" title="Mes absences" subtitle={<>{pending} en attente · {approved} approuvée{approved > 1 ? "s" : ""}</>} />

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
      <div className="flex items-center justify-end">
        <DemanderAbsenceDialog extraTypes={extraTypes} halfDays={leaveOn} />
      </div>

      {balances.length > 0 && (
        <Card>
          <CardContent className="p-4">
            <h2 className="mb-3 text-sm font-semibold text-slate-900">Mes soldes de congés</h2>
            <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {balances.map((b) => (
                <div key={b.kind} className="rounded-lg border border-slate-200 p-3">
                  <dt className="text-xs font-medium text-slate-500">{LEAVE_KIND_LABEL[b.kind]}</dt>
                  <dd className={`mt-1 text-xl font-semibold tabular-nums ${b.availableX100 < 0 ? "text-red-700" : "text-slate-900"}`}>{fmtDays(b.availableX100)}</dd>
                  <dd className="mt-1 text-xs text-slate-500">
                    {b.carryOverX100 > 0 ? `Dont ${fmtDays(b.carryOverX100)} reportés de la période précédente · ` : ""}
                    {b.takenX100 > 0 ? `${fmtDays(b.takenX100)} pris` : "Aucun jour pris"}
                    {b.pendingX100 > 0 ? ` · ${fmtDays(b.pendingX100)} en attente` : ""}
                    {b.accruingX100 > 0 ? ` · ${fmtDays(b.accruingX100)} en cours d'acquisition` : ""}
                  </dd>
                </div>
              ))}
            </dl>
            <p className="mt-2 text-xs text-slate-500">Solde indicatif, calculé sur la période en cours. En cas de doute, voyez votre responsable.</p>
          </CardContent>
        </Card>
      )}

      {absences.length === 0 ? (
        <Card>
          <CardContent className="py-16 text-center">
            <CalendarOff className="h-10 w-10 text-slate-200 mx-auto mb-3" />
            <p className="text-slate-400 font-medium">Aucune absence enregistrée.</p>
            <p className="text-slate-400 text-sm mt-1">Cliquez sur &quot;Demander une absence&quot; pour soumettre une demande.</p>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="p-0">
            <div className="divide-y divide-slate-50">
              {absences.map((absence) => {
                const st   = STATUS_STYLE[absence.status] ?? { label: absence.status, variant: "secondary" as const }
                const days = String(diffDays(absence.startDate, absence.endDate) - (absence.startsAfternoon ? 0.5 : 0) - (absence.endsAtNoon ? 0.5 : 0)).replace(".", ",")
                return (
                  <div key={absence.id} className="px-5 py-3.5 hover:bg-slate-50 transition-colors">
                    <div className="flex items-start justify-between">
                      <div>
                        <p className="text-sm font-semibold text-slate-800">
                          {TYPE_LABELS[absence.type] ?? absence.type}
                        </p>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {formatDate(absence.startDate)} → {formatDate(absence.endDate)}{" "}
                          <span className="text-slate-400">({days}j)</span>
                          {absence.startsAfternoon || absence.endsAtNoon ? <span className="text-slate-500"> · {absence.startDate.getTime() === absence.endDate.getTime() ? (absence.startsAfternoon ? "après-midi" : "matin") : [absence.startsAfternoon ? "dès l'après-midi du premier jour" : "", absence.endsAtNoon ? "jusqu'à midi le dernier jour" : ""].filter(Boolean).join(", ")}</span> : null}
                        </p>
                        {absence.reason && (
                          <p className="text-xs text-slate-400 mt-0.5 italic">{absence.reason}</p>
                        )}
                      </div>
                      <Badge variant={st.variant} className="text-xs shrink-0">{st.label}</Badge>
                    </div>
                    {absence.refusalNote && (
                      <div className="mt-2 bg-red-50 border-l-2 border-red-300 rounded px-3 py-2">
                        <p className="text-xs text-red-700">
                          <span className="font-semibold">Motif du refus : </span>
                          {absence.refusalNote}
                        </p>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
