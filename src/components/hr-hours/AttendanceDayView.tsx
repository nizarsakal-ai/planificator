// Heures RH, lot 3 : présences d'un jour (créneaux publiés, badgeages, retards) et leur validation par un responsable.
// Composant serveur partagé par « /planning-horaire/presences » (aujourd'hui) et « /planning-horaire/presences/AAAA-MM-JJ ».
import { PageBanner } from "@/components/layout/PageBanner"
import { prisma } from "@/lib/prisma"
import { serverNow } from "@/lib/billing/clock"
import type { HrAttendanceScope } from "@/lib/hr-hours/access"
import { addDays, fmtMinutes, formatDay, longDay } from "@/lib/hr-hours/hr-hours.core"
import { ATTENDANCE_STATUSES, DIRECTION_LABEL, FLAG_LABEL, SOURCE_LABEL, STATUS_LABEL, WORKSITE_ZONE_METERS, validationBlocker, type AttendanceStatus } from "@/lib/hr-hours/attendance.core"
import { getAttendanceView, type AttendanceRow } from "@/lib/hr-hours/attendance.service"
import { addManualPunchAction, unvalidateAttendanceAction, validateAllAttendanceAction, validateAttendanceAction, voidPunchAction } from "@/lib/actions/hr-attendance.actions"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { SELECT_CLASS, StockFlash } from "@/components/stock/StockFlash"
import { FormulaireRetour, MessageRetour, ZoneRetour } from "@/components/crm/RetourFormulaire"
import { HrHoursTabs } from "@/components/hr-hours/HrHoursTabs"

const LABEL = "grid min-w-0 grid-cols-1 gap-1 text-sm font-medium text-slate-700"
const BADGE: Record<AttendanceStatus, string> = {
  PRESENT: "bg-green-50 text-green-700", LATE: "bg-amber-50 text-amber-800", ABSENT: "bg-red-50 text-red-700", EXCUSED: "bg-slate-100 text-slate-700",
}
const LINK = "rounded-md border border-slate-200 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"

function hasActivity(r: AttendanceRow) {
  return r.shifts.length > 0 || r.punches.length > 0 || r.excused || !!r.validated
}

export async function AttendanceDayView({ ctx, day, today, params }: { ctx: HrAttendanceScope; day: Date; today: string; params: Record<string, string | string[] | undefined> }) {
  const dayKey = formatDay(day)
  const v = await getAttendanceView(prisma, ctx.companyId, day, serverNow(), ctx.team)
  // Lot 7 : un chef d'équipe ne voit que son équipe ; les autres sections du module restent réservées aux administrateurs.
  const teamOnly = ctx.team !== null
  const shown = v.rows.filter(hasActivity)
  const idle = v.rows.length - shown.length
  const future = dayKey > today
  return (
    <ZoneRetour rendu={Date.now()}>
    <div className="space-y-4">
      <div className="space-y-3">
        {teamOnly
          ? <PageBanner theme="planning" title="Présences de mon équipe" subtitle="Les arrivées et départs des membres de votre équipe, à valider jour par jour" />
          : <><PageBanner theme="planning" title="Planning horaire" subtitle="Les créneaux de chaque salarié, heure par heure" /><HrHoursTabs active="presences" /></>}
      </div>
      <MessageRetour><StockFlash params={params} /></MessageRetour>

      <div className="flex flex-wrap items-center gap-2">
        <a href={`/planning-horaire/presences/${formatDay(addDays(day, -1))}`} className={LINK}>← Jour précédent</a>
        <h2 className="px-1 text-base font-semibold text-slate-900">{longDay(day)}{dayKey === today ? " (aujourd'hui)" : ""}</h2>
        {dayKey < today && <a href={`/planning-horaire/presences/${formatDay(addDays(day, 1))}`} className={LINK}>Jour suivant →</a>}
        {dayKey !== today && <a href="/planning-horaire/presences" className={LINK}>Aujourd&apos;hui</a>}
      </div>
      <p className="text-sm text-slate-500">
        {v.counts.validated} validée{v.counts.validated > 1 ? "s" : ""} · {v.counts.toValidate} prête{v.counts.toValidate > 1 ? "s" : ""} à valider · {v.counts.blocked} à corriger.
        Le retard se compte à partir du début du premier créneau publié, au-delà de 5 minutes. À contrôler avec vos usages.
      </p>

      {dayKey === today && v.counts.toValidate > 0 && <p className="text-xs text-slate-500">La journée n&apos;est pas terminée : aujourd&apos;hui, validez salarié par salarié. La validation groupée est proposée dès le lendemain.</p>}
      {v.counts.toValidate > 0 && dayKey < today && (
        <FormulaireRetour action={validateAllAttendanceAction}>
          <input type="hidden" name="day" value={dayKey} />
          <Button type="submit">{v.counts.toValidate > 1 ? `Valider les ${v.counts.toValidate} journées prêtes` : "Valider la journée prête"}</Button>
        </FormulaireRetour>
      )}

      {shown.length === 0 ? (
        <Card><CardContent className="p-6 text-center text-sm text-slate-500">
          {teamOnly ? "Aucun créneau publié ni badgeage ce jour-là pour votre équipe." : <>Aucun créneau publié ni badgeage ce jour-là. Publiez les créneaux dans <a href="/planning-horaire" className="text-pf-primary-ink underline">Planning</a>.</>}
        </CardContent></Card>
      ) : shown.map((r) => {
        const a = r.assessment
        const blocker = validationBlocker(a, null)
        const status = r.validated?.status ?? a.suggestion
        return (
          <Card key={r.employee.id}><CardContent className="space-y-3 p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="truncate text-sm font-semibold text-slate-900">{r.employee.lastName} {r.employee.firstName}</h3>
                <p className="text-xs text-slate-500">
                  {r.shifts.length > 0 ? `Prévu : ${r.shifts.map((s) => `${s.start} – ${s.end}`).join(", ")}` : "Aucun créneau publié"}
                  {r.excused ? " · absence validée" : ""}
                  {r.worksite ? ` · chantier : ${r.worksite.name}${r.worksite.located ? "" : " (adresse non située : distance inconnue)"}` : ""}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {status && <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${BADGE[status]}`}>{STATUS_LABEL[status]}</span>}
                <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${r.validated ? "bg-pf-primary-soft text-pf-primary-ink" : "bg-slate-100 text-slate-600"}`}>{r.validated ? "Validée" : status ? "À valider" : "En attente"}</span>
                {a.open && <span className="rounded-full bg-blue-50 px-2 py-0.5 text-xs font-medium text-blue-700">Sur place</span>}
                {a.flags.map((f) => <span key={f} className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800">{FLAG_LABEL[f]}</span>)}
                {r.punches.some((p) => !p.voided && p.distance && !p.distance.inZone) && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800" title={`Badgeage par téléphone à plus de ${WORKSITE_ZONE_METERS} m du chantier`}>Loin du chantier</span>}
              </div>
            </div>

            <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
              <div><dt className="text-xs text-slate-500">Prévu</dt><dd className="font-medium tabular-nums text-slate-900">{fmtMinutes(a.plannedMinutes)}</dd></div>
              <div><dt className="text-xs text-slate-500">Pointé</dt><dd className="font-medium tabular-nums text-slate-900">{fmtMinutes(r.validated ? r.validated.workedMinutes : a.workedMinutes)}</dd></div>
              <div><dt className="text-xs text-slate-500">Retard</dt><dd className={`font-medium tabular-nums ${a.lateMinutes > 5 ? "text-amber-800" : "text-slate-900"}`}>{fmtMinutes(r.validated ? r.validated.lateMinutes : a.lateMinutes)}</dd></div>
              <div><dt className="text-xs text-slate-500">Départ anticipé</dt><dd className="font-medium tabular-nums text-slate-900">{fmtMinutes(a.earlyLeaveMinutes)}</dd></div>
            </dl>

            {r.punches.length > 0 && (
              <ul className="divide-y divide-slate-100 rounded-md border border-slate-100 text-sm">
                {r.punches.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
                    <span className={`font-medium tabular-nums ${p.voided ? "text-slate-400 line-through" : "text-slate-900"}`}>{p.time}{p.nextDay ? " (lendemain)" : ""}</span>
                    <span className={p.voided ? "text-slate-400 line-through" : "text-slate-700"}>{DIRECTION_LABEL[p.direction]}</span>
                    <span className="text-xs text-slate-500">{SOURCE_LABEL[p.source]}{p.note ? ` · ${p.note}` : ""}</span>
                    {p.distance && <span className={`text-xs ${p.distance.inZone ? "text-slate-500" : "font-medium text-amber-800"}`}>{p.distance.inZone ? "Dans la zone du chantier" : `Hors zone (plus de ${WORKSITE_ZONE_METERS} m)`}</span>}
                    {p.voided && <span className="text-xs text-slate-500">Annulé : {p.voidReason}</span>}
                    {!p.voided && !r.validated && (
                      <details className="ml-auto">
                        <summary className="cursor-pointer text-xs font-medium text-red-700">Annuler</summary>
                        <FormulaireRetour action={voidPunchAction} className="mt-2 flex flex-wrap items-end gap-2">
                          <input type="hidden" name="punchId" value={p.id} />
                          <label className={LABEL}>Motif<Input name="reason" required maxLength={300} placeholder="Badgé par erreur" /></label>
                          <Button type="submit" variant="outline">Annuler ce badgeage</Button>
                        </FormulaireRetour>
                      </details>
                    )}
                  </li>
                ))}
              </ul>
            )}

            {r.validated ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-slate-500">{r.validated.note ? `Remarque : ${r.validated.note}` : "Journée validée : les badgeages ne peuvent plus être modifiés."}</p>
                <FormulaireRetour action={unvalidateAttendanceAction}>
                  <input type="hidden" name="employeeId" value={r.employee.id} /><input type="hidden" name="day" value={dayKey} />
                  <Button type="submit" variant="outline">Annuler la validation</Button>
                </FormulaireRetour>
              </div>
            ) : future ? null : (
              <FormulaireRetour action={validateAttendanceAction} className="grid grid-cols-1 gap-2 sm:grid-cols-[12rem_1fr_auto] sm:items-end">
                <input type="hidden" name="employeeId" value={r.employee.id} /><input type="hidden" name="day" value={dayKey} />
                <label className={LABEL}>Statut
                  <select name="status" defaultValue={a.suggestion ?? "ABSENT"} className={SELECT_CLASS}>
                    {ATTENDANCE_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
                  </select>
                </label>
                <label className={LABEL}>Remarque (facultative)<Input name="note" maxLength={300} /></label>
                <Button type="submit" disabled={a.open || a.flags.includes("MISSING_OUT")}>Valider</Button>
                {blocker && a.suggestion && <p className="text-xs text-amber-800 sm:col-span-3">{a.open ? "Le salarié est encore sur place : la journée se valide après son départ." : blocker}</p>}
              </FormulaireRetour>
            )}
          </CardContent></Card>
        )
      })}
      {idle > 0 && <p className="text-xs text-slate-500">{idle} salarié{idle > 1 ? "s" : ""} sans créneau publié ni badgeage ce jour-là.</p>}

      {!future && v.rows.length > 0 && (
        <Card><CardContent className="p-4">
          <h2 className="mb-1 text-sm font-semibold text-slate-900">Ajouter un badgeage oublié</h2>
          <p className="mb-3 text-xs text-slate-500">La saisie est tracée à votre nom avec son motif. Un badgeage ne se modifie pas : on l&apos;annule et on saisit le bon.</p>
          <FormulaireRetour action={addManualPunchAction} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
            <input type="hidden" name="day" value={dayKey} />
            <label className={`${LABEL} lg:col-span-2`}>Salarié
              <select name="employeeId" required defaultValue="" className={SELECT_CLASS}>
                <option value="" disabled>Choisir…</option>
                {v.rows.map((r) => <option key={r.employee.id} value={r.employee.id}>{r.employee.lastName} {r.employee.firstName}</option>)}
              </select>
            </label>
            <label className={LABEL}>Sens
              <select name="direction" required defaultValue="OUT" className={SELECT_CLASS}>
                <option value="IN">Arrivée</option><option value="OUT">Départ</option>
              </select>
            </label>
            <label className={LABEL}>Heure<Input name="time" type="time" required /></label>
            <label className={`${LABEL} lg:col-span-2`}>Motif<Input name="reason" required maxLength={300} placeholder="Oubli de badger en partant" /></label>
            <label className="flex items-center gap-2 text-sm text-slate-700 sm:col-span-2 lg:col-span-4"><input type="checkbox" name="nextDay" value="oui" /> L&apos;heure est le lendemain (départ après minuit)</label>
            <div className="flex items-end lg:col-span-2"><Button type="submit" className="w-full">Ajouter</Button></div>
          </FormulaireRetour>
        </CardContent></Card>
      )}
    </div>
    </ZoneRetour>
  )
}
