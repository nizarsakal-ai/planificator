// Heures RH, lot 28 : page des signatures. Toutes les demandes de signature de la société (contrats, avenants,
// attestations) au même endroit : filtre par état, envoi d'un nouveau document au salarié choisi, relance d'une demande
// sans réponse (une fois par 24 heures), retrait, PDF du document signé. Drapeau HR_HOURS_ENABLED + ADMIN/SUPER_ADMIN.
import type { Metadata } from "next"
import { PageBanner } from "@/components/layout/PageBanner"
import { prisma } from "@/lib/prisma"
import { serverNow } from "@/lib/billing/clock"
import { hrHoursPageAccess } from "@/lib/hr-hours/access"
import { addDays, formatDay, localParts, longDay, parseDay } from "@/lib/hr-hours/hr-hours.core"
import { companyTimeZone } from "@/lib/hr-hours/hr-hours.service"
import {
  MAX_DUE_DAYS, SIGNATURE_FILTERS, SIGNATURE_KIND_LABEL, dueLabel, SIGNATURE_STATE_BADGE, SIGNATURE_STATE_LABEL, WAITING_ALERT_DAYS,
  daysWaiting, parseSignatureFilter, pickSignatureContract, reminderAllowed, shortHash, waitingLabel,
} from "@/lib/hr-hours/staff.core"
import { listCompanySignatures } from "@/lib/hr-hours/staff.service"
import { remindSignatureAction, withdrawSignatureAction } from "@/lib/actions/hr-staff.actions"
import { AdminOnlyNotice } from "@/components/stock/AdminOnlyNotice"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { StockFlash } from "@/components/stock/StockFlash"
import { FormulaireRetour, MessageRetour, ZoneRetour } from "@/components/crm/RetourFormulaire"
import { HrHoursTabs } from "@/components/hr-hours/HrHoursTabs"
import { SignatureSendForm, type SignatureRecipient } from "@/components/hr-hours/SignatureSendForm"
import { signatureMailEnabled } from "@/lib/hr-hours/signature-mail.core"

export const metadata: Metadata = { title: "Signatures" }
const STAMP = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" })

export default async function HrSignaturesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await hrHoursPageAccess()
  if (!ctx) return <AdminOnlyNotice />
  const params = await searchParams
  const filter = parseSignatureFilter(params.etat)
  const now = serverNow()
  const [view, timeZone, staff, company] = await Promise.all([
    listCompanySignatures(prisma, ctx.companyId, filter.status, now),
    companyTimeZone(prisma, ctx.companyId),
    prisma.employee.findMany({
      where: { companyId: ctx.companyId, active: true }, orderBy: [{ lastName: "asc" }, { firstName: "asc" }], take: 1000,
      select: { firstName: true, lastName: true, jobTitle: true, contracts: { where: { companyId: ctx.companyId }, select: { id: true, startDate: true, endDate: true }, take: 50 } },
    }),
    prisma.company.findUnique({ where: { id: ctx.companyId }, select: { name: true } }),
  ])
  const today = parseDay(localParts(now, timeZone).day) as Date
  const recipients: SignatureRecipient[] = []
  let withoutContract = 0
  for (const e of staff) {
    const c = pickSignatureContract(e.contracts, today)
    if (c) recipients.push({ contractId: c.id, name: `${e.firstName} ${e.lastName}`.trim(), jobTitle: e.jobTitle ?? "" })
    else withoutContract++
  }
  const total = view.counts.PENDING + view.counts.SIGNED + view.counts.DECLINED + view.counts.WITHDRAWN
  const countOf = (status: (typeof SIGNATURE_FILTERS)[number]["status"]) => (status === null ? total : view.counts[status])

  return (
    <ZoneRetour rendu={Date.now()}>
    <div className="space-y-4">
      <div className="space-y-3">
        <PageBanner theme="planning" title="Planning horaire" subtitle="Les créneaux de chaque salarié, heure par heure" />
        <HrHoursTabs active="signatures" />
      </div>
      <MessageRetour><StockFlash params={params} /></MessageRetour>
      <p className="text-sm text-slate-500">
        Tous les documents envoyés à la signature des salariés : contrats, avenants et attestations. Le salarié signe dans « Mon contrat »,
        avec son compte, en retapant son nom. Relancez une demande restée sans réponse : il reçoit une notification dans l&apos;application{signatureMailEnabled() ? " et un e-mail" : ""}.
      </p>

      <Card><CardContent className="p-4">
        <h2 className="mb-3 text-sm font-semibold text-slate-900">Envoyer un document à signer</h2>
        {recipients.length === 0
          ? <p className="text-sm text-slate-500">Aucun salarié actif n&apos;a de contrat. Saisissez d&apos;abord un contrat dans <a href="/planning-horaire/contrats" className="text-pf-primary-ink underline">Contrats</a>.</p>
          : <SignatureSendForm recipients={recipients} company={company?.name ?? ""} date={longDay(today)} today={formatDay(today)} maxDue={formatDay(addDays(today, MAX_DUE_DAYS))} />}
        {recipients.length > 0 && withoutContract > 0 && (
          <p className="mt-2 text-xs text-slate-500">Salariés actifs sans contrat, absents de la liste : {withoutContract}. Saisissez d&apos;abord leur contrat dans <a href="/planning-horaire/contrats" className="underline">Contrats</a>.</p>
        )}
      </CardContent></Card>

      <nav aria-label="Filtrer les signatures par état" className="flex flex-wrap gap-2">
        {SIGNATURE_FILTERS.map((f) => (
          <a key={f.key} href={f.key === "toutes" ? "/planning-horaire/signatures" : `/planning-horaire/signatures?etat=${f.key}`} aria-current={f.key === filter.key ? "page" : undefined}
            className={`rounded-full border px-3 py-1 text-sm ${f.key === filter.key ? "border-pf-primary-ink bg-pf-primary-ink text-white" : "border-slate-300 text-slate-700 hover:bg-slate-50"}`}>
            {f.label} <span className="tabular-nums">({countOf(f.status)})</span>
          </a>
        ))}
      </nav>

      <Card><CardContent className="relative overflow-x-auto p-0">
        <table className="w-full min-w-[900px] text-sm">
          <caption className="px-3 py-2 text-left text-sm font-semibold text-slate-900">Documents à signer : {filter.label.toLowerCase()} ({view.rows.length})</caption>
          <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
            <tr><th scope="col" className="px-3 py-2">Salarié</th><th scope="col" className="px-3 py-2">Document</th><th scope="col" className="px-3 py-2">État</th><th scope="col" className="px-3 py-2">Suivi</th><th scope="col" className="px-3 py-2"><span className="sr-only">Actions</span></th></tr>
          </thead>
          <tbody>
            {view.rows.length === 0 && <tr><td colSpan={5} className="px-3 py-8 text-center text-slate-400">{filter.key === "toutes" ? "Aucun document envoyé à la signature pour le moment." : "Aucun document dans cet état."}</td></tr>}
            {view.rows.map((r) => {
              const days = daysWaiting(r.requestedAt, now)
              const expired = r.state === "EXPIRED"
              const canRemind = r.status === "PENDING" && !expired && r.employeeActive && reminderAllowed(r.lastReminderAt, now)
              return (
                <tr key={r.id} className="border-t align-top">
                  <td className="px-3 py-2 font-medium text-slate-900">
                    <a href={`/employes/${r.employeeId}`} className="hover:underline">{r.employee}</a>
                    {!r.employeeActive && <span className="block text-xs font-normal text-slate-500">Salarié inactif</span>}
                  </td>
                  <td className="max-w-[20rem] break-words px-3 py-2">
                    {r.title}
                    <span className="block text-xs text-slate-500">{SIGNATURE_KIND_LABEL[r.kind]} · empreinte <span className="font-mono">{shortHash(r.contentHash)}</span></span>
                  </td>
                  <td className="px-3 py-2"><span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${SIGNATURE_STATE_BADGE[r.state]}`}>{SIGNATURE_STATE_LABEL[r.state]}</span></td>
                  <td className="px-3 py-2 text-xs text-slate-600">
                    Envoyé le {STAMP.format(r.requestedAt)}
                    {r.status === "PENDING" && r.dueDate && <span className={`block ${expired ? "font-medium text-rose-700" : ""}`}>{expired ? `délai dépassé : ${dueLabel(r.dueDate)}` : dueLabel(r.dueDate)}</span>}
                    {r.status === "PENDING" && !expired && <span className={`block ${days >= WAITING_ALERT_DAYS ? "font-medium text-amber-700" : ""}`}>{waitingLabel(days)}</span>}
                    {r.status === "PENDING" && r.lastReminderAt && <span className="block">Relancé le {STAMP.format(r.lastReminderAt)}</span>}
                    {r.status === "SIGNED" && <span className="block">Signé le {STAMP.format(r.respondedAt ?? r.requestedAt)} par {r.signerName ?? ""}</span>}
                    {r.status === "DECLINED" && <span className="block">Refusé le {STAMP.format(r.respondedAt ?? r.requestedAt)}{r.declineReason ? ` : ${r.declineReason}` : ""}</span>}
                    {r.status === "WITHDRAWN" && r.respondedAt && <span className="block">Retiré le {STAMP.format(r.respondedAt)}</span>}
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap justify-end gap-2">
                      {r.status === "PENDING" && (canRemind
                        ? <FormulaireRetour action={remindSignatureAction}><input type="hidden" name="signatureId" value={r.id} /><Button type="submit" size="sm" variant="outline" aria-label={`Relancer ${r.employee} pour « ${r.title} »`}>Relancer</Button></FormulaireRetour>
                        : <span className="self-center text-xs text-slate-400">{expired ? "Renvoyez le document pour un nouveau délai" : r.employeeActive ? "Relance possible 24 h après la précédente" : ""}</span>)}
                      {r.status === "PENDING" && (
                        <FormulaireRetour action={withdrawSignatureAction}><input type="hidden" name="signatureId" value={r.id} /><Button type="submit" size="sm" variant="outline" aria-label={`Retirer la demande « ${r.title} » de ${r.employee}`}>Retirer</Button></FormulaireRetour>
                      )}
                      {r.status === "SIGNED" && <a href={`/api/pdf/contrat-signe/${r.id}`} className="self-center text-sm font-medium text-slate-900 underline">Télécharger le PDF</a>}
                      {(r.status === "DECLINED" || r.state === "OUTDATED" || expired) && <a href={`/employes/${r.employeeId}`} className="self-center text-sm text-pf-primary-ink underline">Ouvrir la fiche</a>}
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </CardContent></Card>
    </div>
    </ZoneRetour>
  )
}
