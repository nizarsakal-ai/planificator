// Heures RH, lot 1 : planning à l'heure d'une semaine (lundi → dimanche). Composant serveur : lectures bornées par la
// société du contexte, déjà vérifié par la page. Formulaires à retour explicite (ZoneRetour), comme la pré-paie.
import { PageBanner } from "@/components/layout/PageBanner"
import { prisma } from "@/lib/prisma"
import type { HrHoursContext } from "@/lib/hr-hours/access"
import { addDays, contractAt, dayLabel, fmtClock, fmtMinutes, fmtWeekly, formatDay, LEGAL_WEEK_MINUTES, longDay, nightMinutes, parseDay } from "@/lib/hr-hours/hr-hours.core"
import { annualQuotaMinutes, nightWindow, quotaPhrase } from "@/lib/hr-hours/hours-rules.core"
import { getWeekView, yearOvertimeThroughWeek } from "@/lib/hr-hours/hr-hours.service"
import { publicHolidayName } from "@/lib/hr-hours/leave.core"
import { copyWeekAction, createShiftAction, deleteShiftAction, publishWeekAction, updateShiftAction } from "@/lib/actions/hr-hours.actions"
import { markShiftToReplaceAction } from "@/lib/actions/hr-comfort.actions"
import { isHrComfortEnabled } from "@/lib/hr-hours/hr-comfort-feature-flag"
import { availabilityByEmployee } from "@/lib/hr-hours/comfort.service"
import { outsideAvailability, outsideLabel } from "@/lib/hr-hours/comfort.core"
import { MIN_WEEKLY_REST_MINUTES, legalAlerts, legalAlertsLabel, mayDayShifts, nightAlerts, partTimeAlerts, partTimeSplitAlerts, underMinimumPartTime } from "@/lib/hr-hours/legal-limits.core"
import { nightMinutesOverYear, shiftsJustAfter, shiftsJustBefore, workMinutesOverTwelveWeeks } from "@/lib/hr-hours/legal-limits.service"
import { getHoursRules } from "@/lib/hr-hours/hours-rules.service"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { SELECT_CLASS, StockFlash } from "@/components/stock/StockFlash"
import { FormulaireRetour, MessageRetour, ZoneRetour } from "@/components/crm/RetourFormulaire"
import { HrHoursTabs } from "@/components/hr-hours/HrHoursTabs"

const EDIT_LABEL = "grid min-w-0 grid-cols-1 gap-0.5 text-xs font-medium text-slate-600"
const LINK = "rounded-md border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"

export async function WeekPlanningView({ ctx, monday, today, params }: { ctx: HrHoursContext; monday: Date; today: string; params: Record<string, string | string[] | undefined> }) {
  // Lot 12 : filtre par service. Un identifiant absent de la liste de la société est ignoré : toute l'équipe s'affiche.
  const departments = await prisma.hrDepartment.findMany({ where: { companyId: ctx.companyId }, orderBy: [{ name: "asc" }], take: 100, select: { id: true, name: true } })
  const department = departments.find((d) => d.id === params.service) ?? null
  const query = department ? `?service=${encodeURIComponent(department.id)}` : ""
  const v = await getWeekView(prisma, ctx.companyId, monday, { departmentId: department?.id })
  const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i))
  const mondayKey = formatDay(monday)
  const defaultDay = days.some((d) => formatDay(d) === today) ? today : mondayKey
  const byCell = new Map<string, typeof v.shifts>()
  for (const s of v.shifts) byCell.set(`${s.employeeId}|${s.day}`, [...(byCell.get(`${s.employeeId}|${s.day}`) ?? []), s])
  const totalMinutes = v.shifts.reduce((n, s) => n + s.workMinutes, 0)
  // Lot 5 : bouton « À remplacer » et repère visuel, seulement si le lot est allumé.
  const comfort = isHrComfortEnabled()
  const toReplaceCount = comfort ? v.shifts.filter((s) => s.toReplace).length : 0
  // Lot 33 : créneaux hors des disponibilités déclarées (information seule, salariés ayant déclaré au moins une plage).
  const slots = comfort ? await availabilityByEmployee(prisma, ctx.companyId, v.employees.map((e) => e.id)) : new Map()
  const outside = new Set(v.shifts.filter((s) => outsideAvailability(slots.get(s.employeeId) ?? [], s.day, s.startMinute, s.workMinutes + s.breakMinutes)).map((s) => s.id))
  // Lot 34 : 10 h par jour, 48 h par semaine, 11 h de repos entre deux journées (information seule).
  // Lots 35 et 36 : repos de 35 h, 7 jours travaillés, 44 h en moyenne sur 12 semaines. Lot 38 : pause de 20 min dès 6 h.
  const shown = v.employees.map((e) => e.id)
  // Lot 59 : 35 h avant et après la semaine pour le repos hebdomadaire à cheval sur deux semaines.
  const legal = comfort
    ? legalAlerts(v.shifts, await shiftsJustBefore(prisma, ctx.companyId, shown, v.from, v.timeZone, MIN_WEEKLY_REST_MINUTES), { fromMs: v.from.getTime(), toMs: v.to.getTime(), restReachMinutes: MIN_WEEKLY_REST_MINUTES }, await workMinutesOverTwelveWeeks(prisma, ctx.companyId, shown, monday, v.timeZone), await shiftsJustAfter(prisma, ctx.companyId, shown, v.to, v.timeZone))
    : legalAlerts([])
  // Lot 37 : temps partiel au-delà du plafond des heures complémentaires (règle de la société) ou planifié 35 h ou plus.
  const contractOf = (employeeId: string) => { const mine = v.contracts.filter((c) => c.employeeId === employeeId); return contractAt(mine, days[6]) ?? contractAt(mine, monday) }
  const rules = comfort ? await getHoursRules(prisma, ctx.companyId) : null
  const partTime = rules
    ? partTimeAlerts(v.employees.map((e) => ({ employeeId: e.id, plannedMinutes: v.shifts.filter((s) => s.employeeId === e.id).reduce((n, s) => n + s.workMinutes, 0), contractWeeklyMinutes: contractOf(e.id)?.weeklyMinutes ?? null })), rules)
    : partTimeAlerts([])
  const capWord = rules?.complementaryCap === "THIRD" ? "un tiers" : "un dixième"
  // Lot 39 : travailleur de nuit (3 h de nuit au moins 2 jours, plage de la société) et ses journées de plus de 8 h.
  // Lot 62 : ou 270 h de nuit sur les 12 mois qui finissent avec la semaine affichée.
  const yearNight = rules ? await nightMinutesOverYear(prisma, ctx.companyId, shown, days[6], v.timeZone, nightWindow(rules)) : new Map<string, number>()
  const night = rules
    ? nightAlerts(v.shifts, new Map(v.shifts.map((s) => [s.id, nightMinutes({ startAt: new Date(s.startMs), endAt: new Date(s.endMs) }, v.timeZone, nightWindow(rules))])), yearNight)
    : nightAlerts([], new Map())
  // Lot 40 : temps partiel, une seule coupure par jour, de 2 h au plus.
  const split = comfort
    ? partTimeSplitAlerts(v.shifts, new Set(v.employees.filter((e) => { const w = contractOf(e.id)?.weeklyMinutes; return w !== undefined && w < LEGAL_WEEK_MINUTES }).map((e) => e.id)))
    : new Set<string>()
  // Lot 41 : créneaux du 1er mai (jour chômé) ; contrat à temps partiel de moins de 24 h (repère sur la ligne).
  const mayDay = comfort ? mayDayShifts(v.shifts, v.timeZone) : new Set<string>()
  const legalLabel = legalAlertsLabel(legal, partTime, night, split, mayDay)
  // Lot 52 : heures supplémentaires prévues depuis le 1er janvier, semaine affichée comprise, au-delà du contingent.
  const yearOvertime = comfort ? await yearOvertimeThroughWeek(prisma, ctx.companyId, shown, days[6], v.timeZone) : new Map<string, number>()
  return (
    <ZoneRetour rendu={Date.now()}>
    <div className="space-y-4">
      <div className="space-y-3">
        <PageBanner theme="planning" title="Planning horaire" subtitle="Les créneaux de chaque salarié, heure par heure" />
        <HrHoursTabs active="planning" />
      </div>
      <MessageRetour><StockFlash params={params} /></MessageRetour>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <a href={`/planning-horaire/semaine/${formatDay(addDays(monday, -7))}${query}`} className={LINK} aria-label="Semaine précédente">← Précédente</a>
          <a href={`/planning-horaire${query}`} className={LINK}>Cette semaine</a>
          <a href={`/planning-horaire/semaine/${formatDay(addDays(monday, 7))}${query}`} className={LINK} aria-label="Semaine suivante">Suivante →</a>
        </div>
        <h2 className="text-sm font-semibold text-slate-900">Du {longDay(monday)} au {longDay(days[6])} · {fmtMinutes(totalMinutes, "0h00")} prévues{department ? ` · ${department.name}` : ""}</h2>
      </div>
      {departments.length > 0 && (
        <form method="get" action={`/planning-horaire/semaine/${mondayKey}`} className="flex flex-wrap items-end gap-2">
          <label className="grid gap-1 text-xs font-medium text-slate-600">Service
            <select name="service" defaultValue={department?.id ?? ""} className={SELECT_CLASS}>
              <option value="">Tous les services</option>
              {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </label>
          <button type="submit" className={LINK}>Afficher</button>
          {department && <p className="basis-full text-xs text-slate-500">Seuls les salariés du service « {department.name} » sont affichés ; publier ou copier la semaine ne porte alors que sur eux.</p>}
        </form>
      )}

      {v.employees.length === 0 ? (
        <Card><CardContent className="p-6 text-center text-sm text-slate-500">{department ? `Aucun salarié actif dans le service « ${department.name} ». ` : "Aucun salarié actif. "}Créez d&apos;abord vos salariés dans <a href="/employes" className="text-pf-primary-ink underline">Employés</a>.</CardContent></Card>
      ) : (
        <>
          <Card><CardContent className="p-4">
            <h2 className="mb-3 text-sm font-semibold text-slate-900">Ajouter un créneau</h2>
            <FormulaireRetour action={createShiftAction} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">{department && <input type="hidden" name="service" value={department.id} />}
              <label className="grid min-w-0 grid-cols-1 gap-1 text-sm font-medium text-slate-700 lg:col-span-2">Salarié
                <select name="employeeId" required defaultValue="" className={SELECT_CLASS}>
                  <option value="" disabled>Choisir…</option>
                  {v.employees.map((e) => <option key={e.id} value={e.id}>{e.lastName} {e.firstName}</option>)}
                </select>
              </label>
              <label className="grid min-w-0 grid-cols-1 gap-1 text-sm font-medium text-slate-700">Jour
                <select name="day" required defaultValue={defaultDay} className={`${SELECT_CLASS} capitalize`}>
                  {days.map((d) => <option key={formatDay(d)} value={formatDay(d)}>{dayLabel(d)}</option>)}
                </select>
              </label>
              <label className="grid min-w-0 grid-cols-1 gap-1 text-sm font-medium text-slate-700">Début
                <Input name="start" type="time" required defaultValue="08:00" />
              </label>
              <label className="grid min-w-0 grid-cols-1 gap-1 text-sm font-medium text-slate-700">Fin
                <Input name="end" type="time" required defaultValue="17:00" />
              </label>
              <label className="grid min-w-0 grid-cols-1 gap-1 text-sm font-medium text-slate-700">Pause (min)
                <Input name="breakMinutes" inputMode="numeric" pattern="[0-9]{0,3}" maxLength={3} defaultValue="60" />
              </label>
              <label className="grid min-w-0 grid-cols-1 gap-1 text-sm font-medium text-slate-700 lg:col-span-2">Poste (facultatif)
                <Input name="position" maxLength={80} placeholder="Accueil, cuisine, atelier…" />
              </label>
              <label className="grid min-w-0 grid-cols-1 gap-1 text-sm font-medium text-slate-700 lg:col-span-3">Remarque (facultatif)
                <Input name="note" maxLength={300} />
              </label>
              <div className="flex items-end"><Button type="submit" className="w-full">Ajouter</Button></div>
            </FormulaireRetour>
            <p className="mt-2 text-xs text-slate-500">Une heure de fin avant l&apos;heure de début place la fin le lendemain (travail de nuit).</p>
          </CardContent></Card>

          <Card><CardContent className="overflow-x-auto p-0">
            <table className="w-full min-w-[980px] text-sm">
              <caption className="sr-only">Créneaux de la semaine par salarié</caption>
              <thead className="bg-slate-50 text-left text-xs text-slate-500">
                <tr>
                  <th scope="col" className="sticky left-0 z-10 bg-slate-50 px-3 py-2">Salarié</th>
                  {days.map((d) => { const holiday = publicHolidayName(d); return <th key={formatDay(d)} scope="col" className={`px-2 py-2 ${formatDay(d) === today ? "text-pf-primary-ink" : ""}`}>{dayLabel(d)}{holiday && <span className="block font-medium normal-case text-rose-700">Férié · {holiday}</span>}</th> })}
                  <th scope="col" className="px-3 py-2 text-right">Semaine</th>
                </tr>
              </thead>
              <tbody>
                {v.employees.map((e) => {
                  const mine = v.shifts.filter((s) => s.employeeId === e.id)
                  const planned = mine.reduce((n, s) => n + s.workMinutes, 0)
                  const contract = contractOf(e.id)
                  const over = contract ? planned - contract.weeklyMinutes : 0
                  return (
                    <tr key={e.id} className="border-t align-top">
                      <th scope="row" className="sticky left-0 z-10 max-w-48 bg-white px-3 py-2 text-left font-medium text-slate-900">
                        <span className="block truncate">{e.lastName} {e.firstName}</span>
                        <span className="block truncate text-xs font-normal text-slate-500">{e.jobTitle ?? "—"}</span>
                      </th>
                      {days.map((d) => {
                        const key = formatDay(d), cell = byCell.get(`${e.id}|${key}`) ?? [], absent = v.absentDays.has(`${e.id}|${key}`), halfAbsent = v.halfAbsentDays.has(`${e.id}|${key}`)
                        return (
                          <td key={key} className={`px-2 py-2 ${absent ? "bg-amber-50" : ""}`}>
                            {absent && <span className="mb-1 block text-xs font-medium text-amber-800">Absent</span>}
                            {halfAbsent && <span className="mb-1 block text-xs font-medium text-amber-800">Absent une demi-journée</span>}
                            {cell.length === 0 && !absent && !halfAbsent && <span className="text-slate-300">—</span>}
                            <ul className="space-y-1">
                              {cell.map((s) => (
                                <li key={s.id} className={`rounded-md border px-2 py-1 ${comfort && s.toReplace ? "border-amber-300 bg-amber-50" : s.status === "PUBLISHED" ? "border-green-200 bg-green-50" : "border-dashed border-slate-300 bg-white"}`}>
                                  {comfort && s.toReplace && <span className="block text-xs font-semibold text-amber-800">À remplacer</span>}
                                  {outside.has(s.id) && <span className="block text-xs font-semibold text-orange-700" title="Ce créneau sort des plages de disponibilité déclarées par le salarié">Hors disponibilités</span>}
                                  {legal.longDay.has(s.id) && <span className="block text-xs font-semibold text-red-700" title="Plus de 10 h de travail ce jour-là pour ce salarié">Journée de plus de 10 h</span>}
                                  {night.longNightDay.has(s.id) && <span className="block text-xs font-semibold text-red-700" title={night.byYear?.has(s.employeeId) ? "Travailleur de nuit (270 h de nuit sur 12 mois) : 8 h de travail au plus un jour de nuit" : "Travailleur de nuit cette semaine : 8 h de travail au plus par jour"}>Plus de 8 h (travail de nuit)</span>}
                                  {mayDay.has(s.id) && <span className="block text-xs font-semibold text-red-700" title="Le 1er mai est chômé, sauf dans les activités qui ne peuvent pas s'interrompre ; travaillé, il est payé double">1er mai travaillé</span>}
                                  {split.has(s.id) && <span className="block text-xs font-semibold text-red-700" title="Temps partiel : une seule coupure par jour, de 2 h au plus">Coupure non conforme</span>}
                                  {legal.noBreak.has(s.id) && <span className="block text-xs font-semibold text-red-700" title="Au moins 20 min de pause dès 6 h de travail d'affilée">Sans pause de 20 min</span>}
                                  {legal.shortRest.has(s.id) && <span className="block text-xs font-semibold text-red-700" title="Moins de 11 h de repos depuis la fin de la journée précédente">Repos de moins de 11 h</span>}
                                  <span className="block font-medium tabular-nums text-slate-900">{fmtClock(s.startMinute)} – {fmtClock(s.endMinute)}</span>
                                  <span className="block text-xs text-slate-600">{fmtMinutes(s.workMinutes, "0h00")}{s.breakMinutes > 0 ? ` · pause ${s.breakMinutes} min` : ""}{s.status === "DRAFT" ? " · brouillon" : ""}</span>
                                  {s.position && <span className="block truncate text-xs text-slate-600">{s.position}</span>}
                                  {s.note && <span className="block truncate text-xs italic text-slate-500">{s.note}</span>}
                                  <details className="mt-0.5">
                                    <summary className="cursor-pointer text-xs text-pf-primary-ink underline" aria-label={`Modifier le créneau de ${e.firstName} ${e.lastName} du ${dayLabel(parseDay(s.day) ?? d)} à ${fmtClock(s.startMinute)}`}>Modifier</summary>
                                    <FormulaireRetour action={updateShiftAction} className="mt-1 grid w-44 grid-cols-2 gap-1">{department && <input type="hidden" name="service" value={department.id} />}
                                      <input type="hidden" name="shiftId" value={s.id} />
                                      <label className={`${EDIT_LABEL} col-span-2`}>Jour<Input name="day" type="date" required defaultValue={s.day} className="h-8" /></label>
                                      <label className={EDIT_LABEL}>Début<Input name="start" type="time" required defaultValue={fmtClock(s.startMinute)} className="h-8" /></label>
                                      <label className={EDIT_LABEL}>Fin<Input name="end" type="time" required defaultValue={fmtClock(s.endMinute)} className="h-8" /></label>
                                      <label className={`${EDIT_LABEL} col-span-2`}>Pause (min)<Input name="breakMinutes" inputMode="numeric" pattern="[0-9]{0,3}" maxLength={3} defaultValue={String(s.breakMinutes)} className="h-8" /></label>
                                      <label className={`${EDIT_LABEL} col-span-2`}>Poste<Input name="position" maxLength={80} defaultValue={s.position ?? ""} className="h-8" /></label>
                                      <label className={`${EDIT_LABEL} col-span-2`}>Remarque<Input name="note" maxLength={300} defaultValue={s.note ?? ""} className="h-8" /></label>
                                      <Button type="submit" size="sm" className="col-span-2">Enregistrer</Button>
                                    </FormulaireRetour>
                                  </details>
                                  <FormulaireRetour action={deleteShiftAction}>{department && <input type="hidden" name="service" value={department.id} />}
                                    <input type="hidden" name="shiftId" value={s.id} />
                                    <button type="submit" className="mt-0.5 text-xs text-red-700 underline" aria-label={`Supprimer le créneau de ${e.firstName} ${e.lastName} du ${dayLabel(parseDay(s.day) ?? d)} à ${fmtClock(s.startMinute)}`}>Supprimer</button>
                                  </FormulaireRetour>
                                  {comfort && (
                                    <FormulaireRetour action={markShiftToReplaceAction}>{department && <input type="hidden" name="service" value={department.id} />}
                                      <input type="hidden" name="shiftId" value={s.id} /><input type="hidden" name="toReplace" value={s.toReplace ? "false" : "true"} />
                                      <button type="submit" className="mt-0.5 text-xs text-slate-700 underline" aria-label={`${s.toReplace ? "Annuler le remplacement du" : "Marquer à remplacer le"} créneau de ${e.firstName} ${e.lastName} du ${dayLabel(parseDay(s.day) ?? d)} à ${fmtClock(s.startMinute)}`}>{s.toReplace ? "Annuler le remplacement" : "À remplacer"}</button>
                                    </FormulaireRetour>
                                  )}
                                </li>
                              ))}
                            </ul>
                          </td>
                        )
                      })}
                      <td className="px-3 py-2 text-right tabular-nums">
                        <span className="block font-medium text-slate-900">{fmtMinutes(planned, "0h00")}</span>
                        {contract
                          ? <span className={`block text-xs ${over > 0 ? "font-medium text-amber-700" : "text-slate-500"}`}>sur {fmtWeekly(contract.weeklyMinutes)}{over > 0 ? ` (+${fmtMinutes(over)})` : ""}</span>
                          : <a href="/planning-horaire/contrats" className="block text-xs text-pf-primary-ink underline">Contrat à saisir</a>}
                        {legal.longWeek.has(e.id) && <span className="block text-xs font-semibold text-red-700">Plus de 48 h</span>}
                        {legal.noWeeklyRest.has(e.id) && <span className="block text-xs font-semibold text-red-700" title="Aucune période de 35 h d'affilée sans travail entre lundi 0 h et dimanche minuit">Pas de repos de 35 h</span>}
                        {legal.longAverage.has(e.id) && <span className="block text-xs font-semibold text-red-700" title={`Moyenne de ${fmtMinutes(legal.longAverage.get(e.id) ?? 0)} par semaine sur cette semaine et les 11 précédentes`}>Moyenne au-delà de 44 h sur 12 semaines</span>}
                        {legal.sevenDays.has(e.id) && <span className="block text-xs font-semibold text-red-700" title="Au plus 6 jours de travail par semaine">7 jours travaillés</span>}
                        {night.nightWorkers.has(e.id) && <span className="block text-xs font-medium text-slate-700" title={night.byYear?.has(e.id) ? "Au moins 270 h dans la plage de nuit sur les 12 derniers mois, cette semaine comprise" : "Au moins 3 h dans la plage de nuit au moins 2 jours de la semaine"}>Travailleur de nuit</span>}
                        {rules && (yearOvertime.get(e.id) ?? 0) > annualQuotaMinutes(rules) && <span className="block text-xs font-semibold text-red-700" title={`Heures supplémentaires prévues depuis le 1er janvier, cette semaine comprise, au-delà du ${quotaPhrase(rules)} : contrepartie obligatoire en repos et avis du CSE s'il existe`}>Contingent annuel dépassé ({fmtMinutes(yearOvertime.get(e.id) ?? 0)})</span>}
                        {comfort && underMinimumPartTime(contract?.weeklyMinutes) && <span className="block text-xs font-medium text-slate-700" title="Temps partiel : 24 h par semaine au moins, sauf demande écrite et motivée du salarié ou accord de branche">Contrat de moins de 24 h</span>}
                        {partTime.overCap.has(e.id) && <span className="block text-xs font-semibold text-red-700" title={`Plafond de ${fmtMinutes(partTime.overCap.get(e.id) ?? 0)} d'heures complémentaires par semaine : ${capWord} de la durée du contrat`}>Complémentaires au-delà du plafond</span>}
                        {partTime.fullTime.has(e.id) && <span className="block text-xs font-semibold text-red-700" title="Les heures complémentaires ne peuvent pas porter un temps partiel à 35 h par semaine">Temps partiel à 35 h ou plus</span>}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </CardContent></Card>

          {legalLabel && (
            <p role="status" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900">{legalLabel}</p>
          )}
          {outside.size > 0 && (
            <p className="rounded-md border border-orange-200 bg-orange-50 px-3 py-2 text-sm text-orange-900">
              {outsideLabel(outside.size)} <a href="/planning-horaire/disponibilites" className="font-medium underline">Voir les disponibilités</a>
            </p>
          )}
          {toReplaceCount > 0 && (
            <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              {toReplaceCount} créneau{toReplaceCount > 1 ? "x" : ""} à remplacer cette semaine. <a href="/planning-horaire/remplacements" className="font-medium underline">Voir les remplaçants suggérés</a>
            </p>
          )}

          <Card><CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
            <p className="text-sm text-slate-600">
              {v.shifts.length === 0 ? "Aucun créneau sur cette semaine." : v.draftCount === 0 ? "Tous les créneaux de la semaine sont publiés." : `${v.draftCount} créneau${v.draftCount > 1 ? "x" : ""} en brouillon (bordure en pointillés).`}
            </p>
            <FormulaireRetour action={publishWeekAction}>{department && <input type="hidden" name="service" value={department.id} />}
              <input type="hidden" name="monday" value={mondayKey} />
              <Button type="submit" disabled={v.draftCount === 0}>{department ? `Publier pour « ${department.name} »` : "Publier la semaine"}</Button>
            </FormulaireRetour>
          </CardContent></Card>

          {v.shifts.length > 0 && (
            <Card><CardContent className="p-4">
              <h2 className="mb-1 text-sm font-semibold text-slate-900">Copier cette semaine</h2>
              <p className="mb-3 text-xs text-slate-500">Les créneaux sont recopiés aux mêmes jours et heures, en brouillon. Les jours d&apos;absence validée et les créneaux déjà présents à l&apos;arrivée sont laissés de côté.</p>
              <FormulaireRetour action={copyWeekAction} className="flex flex-wrap items-end gap-3">{department && <input type="hidden" name="service" value={department.id} />}
                <input type="hidden" name="from" value={mondayKey} />
                <label className="grid min-w-0 grid-cols-1 gap-1 text-sm font-medium text-slate-700">Vers la semaine du
                  <Input name="to" type="date" required defaultValue={formatDay(addDays(monday, 7))} />
                </label>
                <Button type="submit" variant="outline">{department ? `Copier pour « ${department.name} »` : "Copier la semaine"}</Button>
              </FormulaireRetour>
              <p className="mt-2 text-xs text-slate-500">N&apos;importe quel jour de la semaine d&apos;arrivée convient : la copie se cale sur son lundi.</p>
            </CardContent></Card>
          )}
        </>
      )}
    </div>
    </ZoneRetour>
  )
}
