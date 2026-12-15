// Heures RH, lot 1 : rapport d'heures d'un mois (prévu par semaine, nuit, heures supplémentaires, pointé). Lecture seule.
// Lot 11 : heures complémentaires des temps partiels, et filtre par service (paramètre d'adresse « service »).
import { annualQuotaMinutes, quotaPhrase, rulesSentence, timeRulesSentence } from "@/lib/hr-hours/hours-rules.core"
import { PUBLIC_HOLIDAY_NAMES } from "@/lib/hr-hours/leave.core"
import { PageBanner } from "@/components/layout/PageBanner"
import { prisma } from "@/lib/prisma"
import type { HrHoursContext } from "@/lib/hr-hours/access"
import { CONTRACT_TYPE_LABEL, addDays, fmtCents, fmtMinutes, fmtWeekly, formatMonth, monthLabel, monthlyBaseMinutes, parseDay } from "@/lib/hr-hours/hr-hours.core"
import { getHoursReport } from "@/lib/hr-hours/hr-hours.service"
import { remainingRestMinutes } from "@/lib/hr-hours/mandatory-rest.core"
import { SELECT_CLASS } from "@/components/stock/StockFlash"
import { Card, CardContent } from "@/components/ui/card"
import { HrHoursTabs } from "@/components/hr-hours/HrHoursTabs"

const LINK = "rounded-md border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
const WEEK = new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", day: "numeric", month: "short" })

export async function HoursReportView({ ctx, from, to, service }: { ctx: HrHoursContext; from: Date; to: Date; service?: string }) {
  const departments = await prisma.hrDepartment.findMany({ where: { companyId: ctx.companyId }, orderBy: [{ name: "asc" }], take: 100, select: { id: true, name: true } })
  // Un identifiant absent de la liste de la société est ignoré : le rapport complet s'affiche.
  const department = departments.find((d) => d.id === service) ?? null
  const { rows, mondays, rules } = await getHoursReport(prisma, ctx.companyId, from, to, { departmentId: department?.id })
  const month = formatMonth(from)
  const query = department ? `?service=${encodeURIComponent(department.id)}` : ""
  const total = (pick: (r: (typeof rows)[number]) => number) => rows.reduce((n, r) => n + pick(r), 0)
  const hasData = rows.some((r) => r.plannedMinutes > 0 || r.workedMinutes > 0)
  return (
    <div className="space-y-4">
      <div className="space-y-3">
        <PageBanner theme="planning" title="Planning horaire" subtitle="Les créneaux de chaque salarié, heure par heure" />
        <HrHoursTabs active="rapport" />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <a href={`/planning-horaire/rapport/${formatMonth(addDays(from, -1))}${query}`} className={LINK} aria-label="Mois précédent">← Précédent</a>
          <a href={`/planning-horaire/rapport${query}`} className={LINK}>Ce mois</a>
          <a href={`/planning-horaire/rapport/${formatMonth(addDays(to, 1))}${query}`} className={LINK} aria-label="Mois suivant">Suivant →</a>
          <h2 className="ml-2 text-sm font-semibold capitalize text-slate-900">{monthLabel(from)}</h2>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          {departments.length > 0 && (
            <form method="get" action={`/planning-horaire/rapport/${month}`} className="flex items-end gap-2">
              <label className="grid gap-1 text-xs font-medium text-slate-600">Service
                <select name="service" defaultValue={department?.id ?? ""} className={SELECT_CLASS}>
                  <option value="">Tous les services</option>
                  {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </select>
              </label>
              <button type="submit" className={LINK}>Afficher</button>
            </form>
          )}
          <a href={`/planning-horaire/rapport/${month}/export${query}`} className="rounded-md bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90">Exporter en Excel</a>
        </div>
      </div>

      {rows.length === 0 ? (
        <Card><CardContent className="p-6 text-center text-sm text-slate-500">{department ? `Aucun salarié dans le service « ${department.name} ».` : "Aucun salarié actif."}</CardContent></Card>
      ) : (
        <Card><CardContent className="overflow-x-auto p-0">
          <table className="w-full min-w-[1400px] text-sm">
            <caption className="sr-only">Heures par salarié pour {monthLabel(from)}</caption>
            <thead className="text-left text-xs text-slate-500">
              <tr className="bg-slate-50">
                <th scope="col" rowSpan={2} className="sticky left-0 z-10 bg-slate-50 px-3 py-2 align-bottom">Salarié</th>
                <th scope="colgroup" colSpan={4} className="border-l px-3 py-1 text-center">Contrat</th>
                <th scope="colgroup" colSpan={mondays.length} className="border-l px-3 py-1 text-center">Heures prévues par semaine</th>
                <th scope="colgroup" colSpan={8} className="border-l px-3 py-1 text-center">Total prévu</th>
                <th scope="colgroup" colSpan={2} className="border-l px-3 py-1 text-center">Pointé</th>
              </tr>
              <tr className="bg-slate-50">
                <th scope="col" className="border-l px-3 py-2">Type</th><th scope="col" className="px-3 py-2 text-right">Hebdo</th><th scope="col" className="px-3 py-2 text-right">Taux</th><th scope="col" className="px-3 py-2 text-right"><abbr title="Base mensuelle : durée hebdomadaire × 52 ÷ 12, et salaire de base s'il est saisi" className="no-underline">Base mens.</abbr></th>
                {mondays.map((m, i) => <th key={m} scope="col" className={`px-2 py-2 text-right normal-case ${i === 0 ? "border-l" : ""}`}>{WEEK.format(parseDay(m) as Date)}</th>)}
                <th scope="col" className="border-l px-3 py-2 text-right">Heures</th><th scope="col" className="px-3 py-2 text-right"><abbr title="Pauses des créneaux, déjà retirées des heures prévues" className="no-underline">Pauses</abbr></th><th scope="col" className="px-3 py-2 text-right">Normales</th><th scope="col" className="px-3 py-2 text-right"><abbr title="Heures complémentaires (temps partiel)" className="no-underline">Compl.</abbr></th><th scope="col" className="px-3 py-2 text-right">Supp.</th><th scope="col" className="px-3 py-2 text-right">Nuit</th><th scope="col" className="px-3 py-2 text-right"><abbr title="Heures prévues un dimanche, déjà comptées dans le total" className="no-underline">Dim.</abbr></th><th scope="col" className="px-3 py-2 text-right"><abbr title="Heures prévues un jour férié" className="no-underline">Férié</abbr></th>
                <th scope="col" className="border-l px-3 py-2 text-right">Heures</th><th scope="col" className="px-3 py-2 text-right">Écart</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.employee.id} className="border-t">
                  <th scope="row" className="sticky left-0 z-10 max-w-48 bg-white px-3 py-2 text-left font-medium text-slate-900">
                    <span className="block truncate">{r.employee.lastName} {r.employee.firstName}</span>
                    <span className="block truncate text-xs font-normal text-slate-500">{r.employee.jobTitle ?? "—"}</span>
                  </th>
                  <td className="border-l px-3 py-2">{r.contract ? CONTRACT_TYPE_LABEL[r.contract.type] : <a href="/planning-horaire/contrats" className="text-pf-primary-ink underline">À saisir</a>}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{r.contract ? fmtWeekly(r.contract.weeklyMinutes) : "—"}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{r.contract?.hourlyRateCents != null ? `${fmtCents(r.contract.hourlyRateCents)} €` : "—"}</td>
                  {/* Lot 25 : base mensuelle en heures (hebdo × 52 ÷ 12) et salaire de base du contrat s'il est saisi. */}
                  <td className="px-3 py-2 text-right tabular-nums">
                    {r.contract ? fmtMinutes(monthlyBaseMinutes(r.contract.weeklyMinutes)) : "—"}
                    {r.contract?.monthlyBaseCents != null && <span className="block whitespace-nowrap text-xs text-slate-500">{fmtCents(r.contract.monthlyBaseCents)} €</span>}
                  </td>
                  {r.weeks.map((w, i) => <td key={w.monday} className={`px-2 py-2 text-right tabular-nums text-slate-600 ${i === 0 ? "border-l" : ""}`}>{fmtMinutes(w.plannedMinutes)}</td>)}
                  <td className="border-l px-3 py-2 text-right font-medium tabular-nums text-slate-900">{fmtMinutes(r.plannedMinutes)}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-slate-600">{fmtMinutes(r.breakMinutes)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmtMinutes(r.normalMinutes)}</td>
                  <td className={`px-3 py-2 text-right tabular-nums ${r.complementaryMinutes > 0 ? "font-medium text-amber-700" : ""}`}>
                    {fmtMinutes(r.complementaryMinutes)}
                    {/* Lot 22 : part majorée à 25 % et semaines au-delà du plafond légal (dixième, tiers au plus). */}
                    {r.complementary25Minutes > 0 && <span className="block text-xs font-normal text-slate-500">dont {fmtMinutes(r.complementary25Minutes)} à 25 %</span>}
                    {/* Lot 23 : plafond porté au tiers par la convention : seul le dépassement du tiers est signalé. */}
                    {(r.complementaryOverThirdWeeks > 0 || (rules.complementaryCap === "TENTH" && r.complementaryOverTenthWeeks > 0)) && (
                      <span className={`mt-0.5 block whitespace-nowrap text-xs font-semibold ${r.complementaryOverThirdWeeks > 0 ? "text-red-700" : "text-amber-800"}`}>
                        {r.complementaryOverThirdWeeks > 0 ? `Au-delà du tiers : ${r.complementaryOverThirdWeeks} sem.` : `Au-delà du dixième : ${r.complementaryOverTenthWeeks} sem.`}
                      </span>
                    )}
                  </td>
                  <td className={`px-3 py-2 text-right tabular-nums ${r.overtimeMinutes > 0 ? "font-medium text-amber-700" : ""}`}>
                    {fmtMinutes(r.overtimeMinutes)}
                    {(r.yearOvertimeMinutes ?? 0) > 0 && (
                      <span className={`mt-0.5 block whitespace-nowrap text-xs ${(r.yearOvertimeMinutes ?? 0) > annualQuotaMinutes(rules) ? "font-semibold text-red-700" : "font-normal text-slate-500"}`} title={`Heures supplémentaires depuis le 1er janvier, ${quotaPhrase(rules)} (réglable dans les réglages de la pré-paie) ; au-delà, contrepartie obligatoire en repos`}>
                        Année : {fmtMinutes(r.yearOvertimeMinutes ?? 0)} / {annualQuotaMinutes(rules) / 60} h
                      </span>
                    )}
                    {(r.mandatoryRestMinutes ?? 0) > 0 && (
                      <span className="mt-0.5 block whitespace-nowrap text-xs font-semibold text-red-700" title="Contrepartie obligatoire en repos pour les heures au-delà du contingent : 50 % jusqu'à 20 salariés, 100 % au-delà (règle légale par défaut ; votre convention peut prévoir autre chose)">
                        Repos dû : {fmtMinutes(r.mandatoryRestMinutes ?? 0)}
                      </span>
                    )}
                    {(r.mandatoryRestMinutes ?? 0) > 0 && r.restTakenMinutes !== undefined && (
                      <span className="mt-0.5 block whitespace-nowrap text-xs font-normal text-slate-600" title="Repos compensateurs validés pris depuis le 1er janvier (une journée = durée hebdomadaire du contrat ÷ 5)">
                        pris {fmtMinutes(r.restTakenMinutes)} · reste {fmtMinutes(remainingRestMinutes(r.mandatoryRestMinutes ?? 0, r.restTakenMinutes))}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmtMinutes(r.nightMinutes)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmtMinutes(r.sundayMinutes)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {fmtMinutes(r.holidayMinutes)}
                    {r.mayDayMinutes > 0 && <span className="mt-0.5 block whitespace-nowrap text-xs font-semibold text-red-700" title="Le 1er mai est chômé ; travaillé, il est payé double">1er mai : {fmtMinutes(r.mayDayMinutes)}</span>}
                  </td>
                  <td className="border-l px-3 py-2 text-right tabular-nums">{fmtMinutes(r.workedMinutes)}</td>
                  <td className={`px-3 py-2 text-right tabular-nums ${r.gapMinutes !== null && r.gapMinutes < 0 ? "text-red-700" : ""}`}>{r.gapMinutes === null ? "–" : r.gapMinutes === 0 ? "0h00" : fmtMinutes(r.gapMinutes)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 bg-slate-50 font-medium">
                <th scope="row" colSpan={5} className="sticky left-0 bg-slate-50 px-3 py-2 text-left">Total</th>
                {mondays.map((m, i) => <td key={m} className={`px-2 py-2 text-right tabular-nums ${i === 0 ? "border-l" : ""}`}>{fmtMinutes(total((r) => r.weeks[i]?.plannedMinutes ?? 0))}</td>)}
                <td className="border-l px-3 py-2 text-right tabular-nums">{fmtMinutes(total((r) => r.plannedMinutes))}</td>
                <td className="px-3 py-2 text-right tabular-nums">{fmtMinutes(total((r) => r.breakMinutes))}</td>
                <td className="px-3 py-2 text-right tabular-nums">{fmtMinutes(total((r) => r.normalMinutes))}</td>
                <td className="px-3 py-2 text-right tabular-nums">{fmtMinutes(total((r) => r.complementaryMinutes))}</td>
                <td className="px-3 py-2 text-right tabular-nums">{fmtMinutes(total((r) => r.overtimeMinutes))}</td>
                <td className="px-3 py-2 text-right tabular-nums">{fmtMinutes(total((r) => r.nightMinutes))}</td>
                <td className="px-3 py-2 text-right tabular-nums">{fmtMinutes(total((r) => r.sundayMinutes))}</td>
                <td className="px-3 py-2 text-right tabular-nums">{fmtMinutes(total((r) => r.holidayMinutes))}</td>
                <td className="border-l px-3 py-2 text-right tabular-nums">{fmtMinutes(total((r) => r.workedMinutes))}</td>
                <td className="px-3 py-2" />
              </tr>
            </tfoot>
          </table>
        </CardContent></Card>
      )}
      {rows.length > 0 && !hasData && <p className="text-sm text-slate-500">Aucun créneau ni pointage sur ce mois. Les heures apparaîtront dès qu&apos;un créneau sera posé dans le planning.</p>}
      <p className="text-xs text-slate-500">
        Heures supplémentaires : heures prévues au-delà de la durée hebdomadaire du contrat, comptées pour les semaines entières qui se terminent dans le mois. Temps partiel (contrat sous 35 h) : les heures entre le contrat et 35 h sont complémentaires, celles au-delà supplémentaires ; une semaine au-delà du plafond est signalée, au-delà du tiers (maximum même avec une convention) en rouge. Contingent annuel : heures supplémentaires depuis le 1er janvier, en rouge au-delà du {quotaPhrase(rules)} (réglable dans les réglages de la pré-paie). Au-delà, « Repos dû » : contrepartie obligatoire en repos de 50 % des heures en plus jusqu'à 20 salariés, 100 % au-delà ; « pris » = repos compensateurs validés depuis le 1er janvier (une journée = durée hebdomadaire ÷ 5), « reste » = repos encore à donner. Heures du dimanche : heures qui tombent un dimanche (à l'heure près, un créneau de nuit est coupé à minuit), déjà comptées dans le total (majoration selon votre convention ou le contrat). Heures de nuit : heures dans la plage de nuit, pause répartie au prorata, changement d'heure compris. Heures de jour férié : heures qui tombent un jour férié retenu (à l'heure près), déjà comptées dans le total ; celles du 1er mai, jour chômé, sont payées double si elles sont travaillées. Pauses : temps de pause saisi sur les créneaux, déjà retiré des heures prévues. Base mensuelle : durée hebdomadaire du contrat × 52 semaines ÷ 12 mois (35 h = 151h40), avec le salaire de base s'il est saisi.
        {" "}{timeRulesSentence(rules, PUBLIC_HOLIDAY_NAMES)}
        {" "}{rulesSentence(rules)} Les règles de votre convention collective (plafond au tiers, taux uniques, plage de nuit, jours fériés retenus) se règlent dans les réglages de la pré-paie. À contrôler avant la paie.
      </p>
    </div>
  )
}
