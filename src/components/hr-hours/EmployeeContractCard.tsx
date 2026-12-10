// Heures RH, lot 7 : le contrat du salarié, visible et modifiable depuis sa fiche (administrateurs seulement ; la page
// vérifie le rôle et le drapeau avant de rendre cette carte, et chaque action revérifie tout côté serveur).
import { prisma } from "@/lib/prisma"
import { serverNow } from "@/lib/billing/clock"
import { CONTRACT_TYPES, CONTRACT_TYPE_LABEL, addDays, fmtCents, fmtWeekly, formatDay, localParts, longDay, parseDay, type ContractLike } from "@/lib/hr-hours/hr-hours.core"
import { companyTimeZone } from "@/lib/hr-hours/hr-hours.service"
import { createContractAction, deleteContractAction, updateContractAction } from "@/lib/actions/hr-hours.actions"
import { requestSignatureAction, withdrawSignatureAction } from "@/lib/actions/hr-staff.actions"
import { CONTRACT_KINDS, MAX_DUE_DAYS, MAX_SIGNATURE_BODY, SIGNATURE_KIND_LABEL, dueLabel, isContractKind, isExpired, type AttestationVars, SIGNATURE_STATE_BADGE, SIGNATURE_STATE_LABEL, contractTerms, shortHash, signatureState } from "@/lib/hr-hours/staff.core"
import { departmentOfEmployee, listEmployeeSignatures } from "@/lib/hr-hours/staff.service"
import { Button } from "@/components/ui/button"
import { AttestationRequestForm } from "@/components/hr-hours/AttestationRequestForm"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { SELECT_CLASS, StockFlash } from "@/components/stock/StockFlash"
import { FormulaireRetour, MessageRetour, ZoneRetour } from "@/components/crm/RetourFormulaire"

const LABEL = "grid min-w-0 grid-cols-1 gap-1 text-sm font-medium text-slate-700"
const euros = (cents: number | null) => (cents === null ? "" : (cents / 100).toFixed(2).replace(".", ","))
const hours = (minutes: number) => String(minutes / 60).replace(".", ",")

function Fields({ c, today }: { c?: ContractLike; today: string }) {
  return (
    <>
      <label className={LABEL}>Type
        <select name="type" required defaultValue={c?.type ?? "CDI"} className={SELECT_CLASS}>
          {CONTRACT_TYPES.map((t) => <option key={t} value={t}>{CONTRACT_TYPE_LABEL[t]}</option>)}
        </select>
      </label>
      <label className={LABEL}>Heures par semaine<Input name="weeklyHours" required inputMode="decimal" maxLength={10} defaultValue={c ? hours(c.weeklyMinutes) : "35"} /></label>
      <label className={LABEL}>Début<Input name="startDate" type="date" required defaultValue={c ? formatDay(c.startDate) : today} /></label>
      <label className={LABEL}>Fin (obligatoire pour CDD et intérim)<Input name="endDate" type="date" defaultValue={c?.endDate ? formatDay(c.endDate) : ""} /></label>
      <label className={LABEL}>Taux horaire brut (€, facultatif)<Input name="hourlyRate" inputMode="decimal" maxLength={12} defaultValue={euros(c?.hourlyRateCents ?? null)} placeholder="12,50" /></label>
      <label className={LABEL}>Base mensuelle brute (€, facultatif)<Input name="monthlyBase" inputMode="decimal" maxLength={14} defaultValue={euros(c?.monthlyBaseCents ?? null)} placeholder="1 900" /></label>
    </>
  )
}

const STAMP = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" })
type SignatureRows = Awaited<ReturnType<typeof listEmployeeSignatures>>

function ContractSignatures({ contractId, terms, rows, active, vars, today, maxDue }: { contractId: string; terms: string; rows: SignatureRows; active: boolean; vars: AttestationVars; today: string; maxDue: string }) {
  // Lot 27 : une demande en attente au plus pour le contrat ou un avenant, et une au plus pour une attestation.
  // Lot 29 : une demande au délai dépassé ne bloque pas un nouvel envoi (elle sera retirée à l'envoi).
  const pending = rows.some((r) => r.status === "PENDING" && isContractKind(r.kind) && !isExpired(r, today))
  const pendingAttestation = rows.some((r) => r.status === "PENDING" && r.kind === "ATTESTATION" && !isExpired(r, today))
  return (
    <div className="mt-2 space-y-2 rounded-md bg-slate-50 p-2">
      <p className="text-xs font-semibold text-slate-700">Signatures du salarié (contrat, avenants, attestations)</p>
      {rows.length === 0 && <p className="text-xs text-slate-500">Aucune signature demandée pour ce contrat.</p>}
      <ul className="space-y-1.5">
        {rows.slice(0, 6).map((r) => {
          const state = signatureState(r, terms, today)
          return (
            <li key={r.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
              <span className={`rounded-full px-2 py-0.5 font-medium ${SIGNATURE_STATE_BADGE[state]}`}>{SIGNATURE_STATE_LABEL[state]}</span>
              <span className="min-w-0 break-words">{r.title}{r.kind === "ATTESTATION" && <span className="text-slate-500"> (attestation)</span>}</span>
              <span>
                {r.status === "SIGNED" ? `· signé le ${STAMP.format(r.respondedAt ?? r.requestedAt)} par ${r.signerName ?? ""}` : r.status === "DECLINED" ? `· refusé le ${STAMP.format(r.respondedAt ?? r.requestedAt)}${r.declineReason ? ` : ${r.declineReason}` : ""}` : `· envoyé le ${STAMP.format(r.requestedAt)}${r.dueDate ? ` · ${dueLabel(r.dueDate)}` : ""}`}
                {" · "}empreinte <span className="font-mono">{shortHash(r.contentHash)}</span>
                {r.status === "SIGNED" && <>{" · "}<a href={`/api/pdf/contrat-signe/${r.id}`} className="font-medium text-slate-900 underline">Télécharger le PDF</a></>}
              </span>
              {r.status === "PENDING" && (
                <FormulaireRetour action={withdrawSignatureAction}><input type="hidden" name="signatureId" value={r.id} /><Button type="submit" size="sm" variant="outline" aria-label={`Retirer la demande de signature « ${r.title} »`}>Retirer</Button></FormulaireRetour>
              )}
            </li>
          )
        })}
      </ul>
      {active && !pending && (
        <details>
          <summary className="cursor-pointer text-xs font-medium text-pf-primary-ink underline">Demander la signature</summary>
          <FormulaireRetour action={requestSignatureAction} className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <input type="hidden" name="contractId" value={contractId} />
            <label className={LABEL}>Nature
              <select name="kind" required defaultValue="CONTRACT" className={SELECT_CLASS}>{CONTRACT_KINDS.map((k) => <option key={k} value={k}>{SIGNATURE_KIND_LABEL[k]}</option>)}</select>
            </label>
            <label className={LABEL}>Titre (facultatif)<Input name="title" maxLength={120} placeholder="Avenant : passage à 39 h" /></label>
            <label className={LABEL}>À signer au plus tard le (facultatif)<Input name="dueDate" type="date" min={today} max={maxDue} /></label>
            <label className={`${LABEL} sm:col-span-2`}>Texte du contrat ou de l&apos;avenant (facultatif)
              <textarea name="body" rows={6} maxLength={MAX_SIGNATURE_BODY} className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-normal text-slate-900" placeholder="Collez ici le texte que le salarié doit lire. Les termes ci-dessous sont toujours joints." />
            </label>
            <p className="text-xs text-slate-500 sm:col-span-2">Termes joints : {terms}. Si vous modifiez le contrat ensuite, la signature sera à refaire.</p>
            <div className="sm:col-span-2"><Button type="submit" size="sm">Envoyer au salarié</Button></div>
          </FormulaireRetour>
        </details>
      )}
      {active && !pendingAttestation && (
        <details>
          <summary className="cursor-pointer text-xs font-medium text-pf-primary-ink underline">Faire signer une attestation</summary>
          <AttestationRequestForm contractId={contractId} vars={vars} today={today} maxDue={maxDue} />
        </details>
      )}
    </div>
  )
}

export async function EmployeeContractCard({ companyId, employeeId, active, params }: { companyId: string; employeeId: string; active: boolean; params: Record<string, string | string[] | undefined> }) {
  const [rows, timeZone, signatures, department, who] = await Promise.all([
    prisma.employeeContract.findMany({ where: { companyId, employeeId }, orderBy: [{ startDate: "desc" }], take: 50, select: { id: true, employeeId: true, type: true, startDate: true, endDate: true, weeklyMinutes: true, hourlyRateCents: true, monthlyBaseCents: true } }),
    companyTimeZone(prisma, companyId),
    listEmployeeSignatures(prisma, companyId, employeeId),
    departmentOfEmployee(prisma, companyId, employeeId),
    prisma.employee.findFirst({ where: { id: employeeId, companyId }, select: { firstName: true, lastName: true, jobTitle: true, company: { select: { name: true } } } }),
  ])
  const contracts = rows as ContractLike[]
  const todayKey = localParts(serverNow(), timeZone).day
  const today = parseDay(todayKey) as Date
  // Lot 27 : ce qui remplit les modèles d'attestation.
  const vars: AttestationVars = { employee: who ? `${who.firstName} ${who.lastName}`.trim() : "", jobTitle: who?.jobTitle ?? "", company: who?.company.name ?? "", date: longDay(today) }
  const state = (c: ContractLike) => (c.startDate.getTime() > today.getTime() ? "À venir" : !c.endDate || c.endDate.getTime() >= today.getTime() ? "En cours" : "Terminé")
  return (
    <ZoneRetour rendu={Date.now()}>
      <Card><CardContent className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900">Contrat de travail</h2>
          <a href="/planning-horaire/contrats" className="text-xs text-pf-primary-ink underline">Tous les contrats</a>
        </div>
        <MessageRetour><StockFlash params={params} /></MessageRetour>
        <p className="text-sm text-slate-600">Service : <span className="font-medium text-slate-900">{department ?? "aucun"}</span> · <a href="/planning-horaire/services" className="text-xs text-pf-primary-ink underline">Changer</a></p>
        {contracts.length === 0 && <p className="text-sm text-slate-500">Aucun contrat enregistré. La durée hebdomadaire du contrat sert au planning horaire et au rapport d&apos;heures.</p>}
        <ul className="space-y-2">
          {contracts.map((c) => (
            <li key={c.id} className="rounded-md border border-slate-200 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium text-slate-900">{CONTRACT_TYPE_LABEL[c.type]}</span>
                <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${state(c) === "En cours" ? "bg-green-50 text-green-700" : "bg-slate-100 text-slate-600"}`}>{state(c)}</span>
              </div>
              <p className="mt-1 text-sm text-slate-600">
                Depuis le {longDay(c.startDate)}{c.endDate ? ` jusqu'au ${longDay(c.endDate)}` : ""} · {fmtWeekly(c.weeklyMinutes)}
                {c.hourlyRateCents !== null ? ` · ${fmtCents(c.hourlyRateCents)} € de l'heure` : ""}{c.monthlyBaseCents !== null ? ` · ${fmtCents(c.monthlyBaseCents)} € par mois` : ""}
              </p>
              {/* Lot 10 : signature du contrat ou d'un avenant par le salarié ; lot 27 : attestations. */}
              <ContractSignatures contractId={c.id} terms={contractTerms(c)} rows={signatures.filter((x) => x.contractId === c.id)} active={active} vars={vars} today={todayKey} maxDue={formatDay(addDays(today, MAX_DUE_DAYS))} />
              <details className="mt-2">
                <summary className="cursor-pointer text-xs font-medium text-pf-primary-ink underline">Modifier ce contrat</summary>
                <FormulaireRetour action={updateContractAction} className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <input type="hidden" name="contractId" value={c.id} />
                  <Fields c={c} today={todayKey} />
                  <div className="sm:col-span-2"><Button type="submit">Enregistrer les changements</Button></div>
                </FormulaireRetour>
                <FormulaireRetour action={deleteContractAction} className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                  <input type="hidden" name="contractId" value={c.id} />
                  <label className="flex items-center gap-1.5 text-xs text-slate-600"><input type="checkbox" name="confirm" value="oui" required /> Supprimer ce contrat (saisi par erreur)</label>
                  <Button type="submit" size="sm" variant="outline">Supprimer</Button>
                </FormulaireRetour>
              </details>
            </li>
          ))}
        </ul>
        {active && (
          <details open={contracts.length === 0}>
            <summary className="cursor-pointer text-sm font-medium text-pf-primary-ink underline">Ajouter un contrat</summary>
            <FormulaireRetour action={createContractAction} className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <input type="hidden" name="employeeId" value={employeeId} />
              <Fields today={todayKey} />
              <div className="sm:col-span-2"><Button type="submit">Enregistrer le contrat</Button></div>
            </FormulaireRetour>
            <p className="mt-2 text-xs text-slate-500">Deux contrats ne peuvent pas se chevaucher : mettez d&apos;abord une date de fin au contrat en cours.</p>
          </details>
        )}
      </CardContent></Card>
    </ZoneRetour>
  )
}
