// Heures RH, lot 10 : « Mon contrat » — le salarié connecté lit les termes de son contrat et signe (ou refuse) le
// contrat ou l'avenant que son responsable lui soumet. Drapeau HR_HOURS_ENABLED ; la fiche est celle de la session,
// jamais lue de l'adresse. Signature électronique simple : le compte connecté, le nom retapé, la case d'accord.
import type { Metadata } from "next"
import { PageBanner } from "@/components/layout/PageBanner"
import { prisma } from "@/lib/prisma"
import { serverNow } from "@/lib/billing/clock"
import { hrSelfContractPageAccess } from "@/lib/hr-hours/access"
import { formatDay, localParts, parseDay } from "@/lib/hr-hours/hr-hours.core"
import { companyTimeZone } from "@/lib/hr-hours/hr-hours.service"
import { SIGNATURE_KIND_LABEL, dueLabel, isContractKind, isExpired, SIGNATURE_STATE_BADGE, SIGNATURE_STATE_LABEL, contractTerms, shortHash, signatureState } from "@/lib/hr-hours/staff.core"
import { getMyContractView } from "@/lib/hr-hours/staff.service"
import { declineMyContractAction, requestSignatureCodeAction, signMyContractAction } from "@/lib/actions/hr-staff.actions"
import { PARTIES_BADGE, PARTIES_LABEL, isContractSignatureOtpEnabled, maskEmail, partiesState } from "@/lib/hr-hours/contract-signature.core"
import { latestCodeInfo } from "@/lib/hr-hours/contract-signature.service"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { StockFlash } from "@/components/stock/StockFlash"
import { FormulaireRetour, MessageRetour, ZoneRetour } from "@/components/crm/RetourFormulaire"

export const metadata: Metadata = { title: "Mon contrat" }
const LABEL = "grid min-w-0 grid-cols-1 gap-1 text-sm font-medium text-slate-700"
const SUBTITLE = "Les termes de votre contrat et les documents à signer"
const STAMP = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" })
const HOUR = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" })

export default async function MyContractPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const self = await hrSelfContractPageAccess()
  const params = await searchParams
  if (!self) {
    return (
      <div className="space-y-4">
        <PageBanner theme="planning" title="Mon contrat" subtitle={SUBTITLE} />
        <Card><CardContent className="p-6 text-center text-sm text-slate-500">Votre compte n&apos;a pas de fiche salarié active dans cette entreprise : il n&apos;y a pas de contrat à afficher.</CardContent></Card>
      </div>
    )
  }
  const [{ contracts, signatures }, timeZone] = await Promise.all([getMyContractView(prisma, self), companyTimeZone(prisma, self.companyId)])
  const today = parseDay(localParts(serverNow(), timeZone).day) as Date
  const termsOf = new Map(contracts.map((c) => [c.id, contractTerms(c)]))
  const current = contracts.find((c) => c.startDate.getTime() <= today.getTime() && (!c.endDate || c.endDate.getTime() >= today.getTime())) ?? contracts.find((c) => c.startDate.getTime() > today.getTime())
  const pending = signatures.filter((s) => s.status === "PENDING")
  const answered = signatures.filter((s) => s.status !== "PENDING")
  // Signature avec code (drapeau CONTRACT_SIGNATURE_OTP_ENABLED) : code par e-mail si le compte a une adresse.
  const otp = isContractSignatureOtpEnabled()
  const [account, codes] = otp
    ? await Promise.all([prisma.user.findUnique({ where: { id: self.userId }, select: { email: true } }), latestCodeInfo(prisma, self, pending.map((s) => s.id))])
    : [null, new Map<string, { email: string; expiresAt: Date }>()]
  const otpEmail = otp && account?.email?.includes("@") ? account.email : null
  return (
    <ZoneRetour rendu={Date.now()}>
    <div className="space-y-4">
      <PageBanner theme="planning" title="Mon contrat" subtitle={SUBTITLE} />
      <MessageRetour><StockFlash params={params} /></MessageRetour>

      <Card><CardContent className="space-y-1 p-4">
        <h2 className="text-sm font-semibold text-slate-900">Mon contrat en cours</h2>
        {current ? <p className="text-sm text-slate-700">{termsOf.get(current.id)}</p> : <p className="text-sm text-slate-500">Aucun contrat en cours n&apos;est enregistré pour vous. Parlez-en à votre responsable.</p>}
      </CardContent></Card>

      <Card><CardContent className="space-y-3 p-4">
        <h2 className="text-sm font-semibold text-slate-900">À signer</h2>
        {pending.length === 0 && <p className="text-sm text-slate-400">Aucun document n&apos;attend votre signature.</p>}
        {pending.map((s) => {
          // Lot 27 : une attestation ne porte pas les termes du contrat : elle reste signable si le contrat change.
          const changed = isContractKind(s.kind) && termsOf.get(s.contractId) !== s.terms
          // Lot 29 : après la date limite, le document ne peut plus être signé.
          const expired = isExpired(s, formatDay(today))
          return (
            <section key={s.id} aria-label={s.title} className="space-y-3 rounded-md border border-slate-200 p-3">
              <div>
                <p className="text-xs font-medium text-slate-500">{SIGNATURE_KIND_LABEL[s.kind]} · envoyé le {STAMP.format(s.requestedAt)}{s.dueDate ? ` · ${dueLabel(s.dueDate)}` : ""}</p>
                <h3 className="break-words text-base font-semibold text-slate-900">{s.title}</h3>
              </div>
              {s.terms && <p className="rounded-md bg-slate-50 p-3 text-sm text-slate-800"><span className="font-medium">Termes :</span> {s.terms}</p>}
              {s.body && <div className="max-h-96 overflow-y-auto whitespace-pre-wrap break-words rounded-md border border-slate-200 p-3 text-sm text-slate-800">{s.body}</div>}
              <p className="text-xs text-slate-500">Empreinte du document : <span className="font-mono">{shortHash(s.contentHash)}</span></p>
              {expired ? (
                <p className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">Le délai pour signer ce document est dépassé. Votre responsable doit vous le renvoyer.</p>
              ) : changed ? (
                <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">Le contrat a été modifié depuis cet envoi : ce document ne peut plus être signé. Votre responsable doit vous en renvoyer un.</p>
              ) : otpEmail ? (
                <div className="space-y-3">
                  {/* Étape 1 : code à usage unique envoyé par e-mail ; étape 2 : code + nom retapé. */}
                  <FormulaireRetour action={requestSignatureCodeAction} className="flex flex-wrap items-center gap-2 rounded-md bg-slate-50 p-3">
                    <input type="hidden" name="signatureId" value={s.id} />
                    <p className="min-w-0 flex-1 text-sm text-slate-700">
                      {codes.get(s.id) && codes.get(s.id)!.expiresAt.getTime() > serverNow().getTime()
                        ? <>Code envoyé à <span className="font-medium">{maskEmail(codes.get(s.id)!.email)}</span>, valable jusqu&apos;à {HOUR.format(codes.get(s.id)!.expiresAt)}.</>
                        : <>Pour signer, recevez d&apos;abord un code à 6 chiffres à l&apos;adresse <span className="font-medium">{maskEmail(otpEmail)}</span>.</>}
                    </p>
                    <Button type="submit" size="sm" variant="outline">{codes.get(s.id) ? "Renvoyer un code" : "Recevoir mon code par e-mail"}</Button>
                  </FormulaireRetour>
                  <FormulaireRetour action={signMyContractAction} className="grid grid-cols-1 gap-3 sm:grid-cols-[10rem_1fr_auto] sm:items-end">
                    <input type="hidden" name="signatureId" value={s.id} />
                    <label className="flex items-start gap-2 text-sm text-slate-700 sm:col-span-3"><input type="checkbox" name="accept" value="oui" required className="mt-1" /> J&apos;ai lu ce document en entier et je l&apos;accepte.</label>
                    <label className={LABEL}>Code reçu par e-mail<Input name="code" required inputMode="numeric" pattern="[0-9 ]{6,7}" maxLength={7} autoComplete="one-time-code" placeholder="123456" /></label>
                    <label className={LABEL}>Écrivez votre prénom et votre nom<Input name="signerName" required maxLength={120} autoComplete="off" /></label>
                    <Button type="submit">Signer</Button>
                  </FormulaireRetour>
                </div>
              ) : (
                <FormulaireRetour action={signMyContractAction} className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
                  <input type="hidden" name="signatureId" value={s.id} />
                  <label className="flex items-start gap-2 text-sm text-slate-700 sm:col-span-2"><input type="checkbox" name="accept" value="oui" required className="mt-1" /> J&apos;ai lu ce document en entier et je l&apos;accepte.</label>
                  <label className={LABEL}>Pour signer, écrivez votre prénom et votre nom<Input name="signerName" required maxLength={120} autoComplete="off" /></label>
                  <Button type="submit">Signer</Button>
                </FormulaireRetour>
              )}
              <details>
                <summary className="cursor-pointer text-xs font-medium text-pf-primary-ink underline">Je ne veux pas signer</summary>
                <FormulaireRetour action={declineMyContractAction} className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
                  <input type="hidden" name="signatureId" value={s.id} />
                  <label className={LABEL}>Motif (facultatif)<Input name="reason" maxLength={300} placeholder="Ce qui ne convient pas" /></label>
                  <Button type="submit" variant="outline">Refuser de signer</Button>
                </FormulaireRetour>
              </details>
            </section>
          )
        })}
        <p className="text-xs text-slate-500">Votre signature est enregistrée avec votre compte{otpEmail ? ", le code reçu par e-mail" : ""}, la date et l&apos;heure. C&apos;est une signature électronique simple : elle ne remplace pas une signature qualifiée quand la loi en exige une.</p>
      </CardContent></Card>

      <Card><CardContent className="space-y-3 p-4">
        <h2 className="text-sm font-semibold text-slate-900">Documents déjà traités</h2>
        {answered.length === 0 ? <p className="text-sm text-slate-400">Rien pour l&apos;instant.</p> : (
          <ul className="divide-y">
            {answered.map((s) => {
              const state = signatureState(s, termsOf.get(s.contractId) ?? s.terms)
              return (
                <li key={s.id} className="space-y-1 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="min-w-0 break-words text-sm font-medium text-slate-900">{s.title}</p>
                    <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${otp && state === "SIGNED" && isContractKind(s.kind) ? PARTIES_BADGE[partiesState(s)] : SIGNATURE_STATE_BADGE[state]}`}>{otp && state === "SIGNED" && isContractKind(s.kind) ? PARTIES_LABEL[partiesState(s)] : SIGNATURE_STATE_LABEL[state]}</span>
                  </div>
                  {s.terms && <p className="text-sm text-slate-600">{s.terms}</p>}
                  <p className="text-xs text-slate-500">
                    {s.status === "SIGNED" ? `Signé le ${STAMP.format(s.respondedAt ?? s.requestedAt)} par ${s.signerName ?? ""}` : `Refusé le ${STAMP.format(s.respondedAt ?? s.requestedAt)}${s.declineReason ? ` : ${s.declineReason}` : ""}`}
                    {" · "}empreinte <span className="font-mono">{shortHash(s.contentHash)}</span>
                    {s.status === "SIGNED" && <>{" · "}<a href={`/api/pdf/contrat-signe/${s.id}`} className="font-medium text-slate-900 underline">Télécharger le PDF</a></>}
                  </p>
                  {otp && s.employerSignedAt && <p className="text-xs text-slate-500">Signé pour l&apos;employeur le {STAMP.format(s.employerSignedAt)} par {s.employerSignerName ?? ""}{s.deliveredAt ? ` · remis par e-mail le ${STAMP.format(s.deliveredAt)}` : ""}</p>}
                  {s.body && <details><summary className="cursor-pointer text-xs font-medium text-pf-primary-ink underline">Relire le texte</summary><div className="mt-2 max-h-96 overflow-y-auto whitespace-pre-wrap break-words rounded-md border border-slate-200 p-3 text-sm text-slate-800">{s.body}</div></details>}
                </li>
              )
            })}
          </ul>
        )}
      </CardContent></Card>
    </div>
    </ZoneRetour>
  )
}
