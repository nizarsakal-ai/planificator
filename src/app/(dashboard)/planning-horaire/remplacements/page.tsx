// Heures RH, lot 5 : créneaux à remplacer. Drapeaux HR_HOURS_ENABLED et HR_COMFORT_ENABLED + ADMIN/SUPER_ADMIN.
// Un créneau est marqué « à remplacer » depuis le planning de la semaine ; cette page propose à qui le confier. La
// suggestion est une aide : c'est le responsable qui choisit. Lot 8 : il peut confier le créneau lui-même, ou le proposer
// au salarié, qui accepte ou refuse depuis « Mon planning ».
import type { Metadata } from "next"
import { PageBanner } from "@/components/layout/PageBanner"
import { prisma } from "@/lib/prisma"
import { serverNow } from "@/lib/billing/clock"
import { hrComfortPageAccess } from "@/lib/hr-hours/access"
import { fmtClock, fmtMinutes, formatDay, longDay, mondayOf, parseDay } from "@/lib/hr-hours/hr-hours.core"
import { AVAILABILITY_LABEL } from "@/lib/hr-hours/comfort.core"
import { listReplacementsView } from "@/lib/hr-hours/comfort.service"
import { cancelShiftOfferAction, markShiftToReplaceAction, proposeShiftAction, reassignShiftAction } from "@/lib/actions/hr-comfort.actions"
import { AdminOnlyNotice } from "@/components/stock/AdminOnlyNotice"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { StockFlash } from "@/components/stock/StockFlash"
import { FormulaireRetour, MessageRetour, ZoneRetour } from "@/components/crm/RetourFormulaire"
import { HrHoursTabs } from "@/components/hr-hours/HrHoursTabs"

export const metadata: Metadata = { title: "Remplacements" }
const BADGE = { COVERS: "bg-emerald-100 text-emerald-800", NONE_DECLARED: "bg-slate-100 text-slate-600", NOT_COVERING: "bg-amber-100 text-amber-800" } as const

export default async function HrReplacementsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await hrComfortPageAccess()
  if (!ctx) return <AdminOnlyNotice />
  const params = await searchParams
  const v = await listReplacementsView(prisma, ctx.companyId, serverNow())
  return (
    <ZoneRetour rendu={Date.now()}>
    <div className="space-y-4">
      <div className="space-y-3">
        <PageBanner theme="planning" title="Planning horaire" subtitle="Les créneaux de chaque salarié, heure par heure" />
        <HrHoursTabs active="remplacements" />
      </div>
      <MessageRetour><StockFlash params={params} /></MessageRetour>
      <p className="text-sm text-slate-500">
        Quand un salarié ne peut pas venir, marquez son créneau « à remplacer » dans le <a href="/planning-horaire" className="text-pf-primary-ink underline">planning</a>. Il apparaît ici avec les salariés libres,
        classés selon leurs disponibilités déclarées et les heures qui leur restent au contrat cette semaine-là. Les absents et ceux qui travaillent déjà sur ces heures ne sont pas proposés.
        « Confier » attribue le créneau tout de suite ; « Proposer » envoie un message au salarié, qui accepte ou refuse lui-même.
      </p>

      {v.rows.length === 0 && <Card><CardContent className="p-6 text-center text-sm text-slate-400">Aucun créneau à remplacer pour l&apos;instant.</CardContent></Card>}
      {v.rows.map((r) => {
        const day = parseDay(r.day) as Date
        return (
          <Card key={r.id}><CardContent className="space-y-3 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-sm font-semibold text-slate-900 first-letter:uppercase">{longDay(day)} · <span className="tabular-nums">{fmtClock(r.startMinute)} – {fmtClock(r.endMinute)}</span></h2>
                <p className="break-words text-sm text-slate-600">Prévu : {r.employee} · {fmtMinutes(r.workMinutes, "0h00")}{r.position ? ` · ${r.position}` : ""}</p>
                <a href={`/planning-horaire/semaine/${formatDay(mondayOf(day))}`} className="text-xs text-pf-primary-ink underline">Voir la semaine</a>
              </div>
              <FormulaireRetour action={markShiftToReplaceAction}>
                <input type="hidden" name="shiftId" value={r.id} /><input type="hidden" name="toReplace" value="false" />
                <Button type="submit" size="sm" variant="outline" aria-label={`Annuler le remplacement du créneau de ${r.employee}`}>Annuler le remplacement</Button>
              </FormulaireRetour>
            </div>
            {r.suggestions.length === 0 ? <p className="text-sm text-slate-500">Personne n&apos;est libre sur ces heures.</p> : (
              <ol className="divide-y divide-slate-100 rounded-md border border-slate-200">
                {r.suggestions.map((s, i) => {
                  const offer = r.offers.find((o) => o.employeeId === s.id)
                  return (
                  <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                    <div className="min-w-0">
                      <span className="block break-words text-sm font-medium text-slate-900">{i + 1}. {s.name}</span>
                      <span className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                        <span className={`inline-block rounded-full px-2 py-0.5 font-medium ${BADGE[s.availability]}`}>{AVAILABILITY_LABEL[s.availability]}</span>
                        {offer?.status === "PENDING" && <span className="inline-block rounded-full bg-sky-100 px-2 py-0.5 font-medium text-sky-800">Proposé, réponse attendue</span>}
                        {offer?.status === "DECLINED" && <span className="inline-block rounded-full bg-red-100 px-2 py-0.5 font-medium text-red-800">A refusé</span>}
                        <span>{s.remainingMinutes === null ? "Pas de contrat saisi" : s.overContract ? `Dépasserait son contrat de ${fmtMinutes(-s.remainingMinutes)}` : `Resterait ${fmtMinutes(s.remainingMinutes, "0h00")} au contrat`}</span>
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {offer?.status === "PENDING" ? (
                        <FormulaireRetour action={cancelShiftOfferAction}>
                          <input type="hidden" name="offerId" value={offer.id} />
                          <Button type="submit" size="sm" variant="outline" aria-label={`Retirer la proposition faite à ${s.name}`}>Retirer la proposition</Button>
                        </FormulaireRetour>
                      ) : (
                        <FormulaireRetour action={proposeShiftAction}>
                          <input type="hidden" name="shiftId" value={r.id} /><input type="hidden" name="employeeId" value={s.id} />
                          <Button type="submit" size="sm" variant="outline" aria-label={`Proposer le créneau à ${s.name}`}>{offer ? "Proposer à nouveau" : "Proposer"}</Button>
                        </FormulaireRetour>
                      )}
                      <FormulaireRetour action={reassignShiftAction}>
                        <input type="hidden" name="shiftId" value={r.id} /><input type="hidden" name="employeeId" value={s.id} />
                        <Button type="submit" size="sm" aria-label={`Confier le créneau à ${s.name}`}>Confier</Button>
                      </FormulaireRetour>
                    </div>
                  </li>
                  )
                })}
              </ol>
            )}
          </CardContent></Card>
        )
      })}
    </div>
    </ZoneRetour>
  )
}
