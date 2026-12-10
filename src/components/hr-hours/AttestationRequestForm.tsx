"use client"
// Heures RH, lot 27 : envoi d'une attestation à signer. Le responsable choisit un modèle (remise de matériel, règlement
// intérieur, consignes de sécurité, charte informatique ou texte libre) : le titre et le texte se remplissent avec la
// fiche du salarié, puis restent modifiables avant l'envoi. Le serveur revérifie tout (nature, longueur, texte présent).
import { useState } from "react"
import { requestSignatureAction } from "@/lib/actions/hr-staff.actions"
import { ATTESTATION_TEMPLATES, MAX_SIGNATURE_BODY, fillAttestation, type AttestationVars } from "@/lib/hr-hours/staff.core"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { SELECT_CLASS } from "@/components/stock/StockFlash"
import { FormulaireRetour } from "@/components/crm/RetourFormulaire"

const LABEL = "grid min-w-0 grid-cols-1 gap-1 text-sm font-medium text-slate-700"

export function AttestationRequestForm({ contractId, vars, today, maxDue }: { contractId: string; vars: AttestationVars; today: string; maxDue: string }) {
  const first = ATTESTATION_TEMPLATES[0]
  const [title, setTitle] = useState(first.title)
  const [body, setBody] = useState(fillAttestation(first.text, vars))
  const pick = (key: string) => {
    const t = ATTESTATION_TEMPLATES.find((x) => x.key === key) ?? first
    setTitle(t.title)
    setBody(fillAttestation(t.text, vars))
  }
  return (
    <FormulaireRetour action={requestSignatureAction} className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
      <input type="hidden" name="contractId" value={contractId} />
      <input type="hidden" name="kind" value="ATTESTATION" />
      <label className={LABEL}>Modèle
        <select defaultValue={first.key} onChange={(e) => pick(e.target.value)} className={SELECT_CLASS}>
          {ATTESTATION_TEMPLATES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
        </select>
      </label>
      <label className={LABEL}>Titre<Input name="title" maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Attestation de remise de matériel" /></label>
<label className={LABEL}>À signer au plus tard le (facultatif)<Input name="dueDate" type="date" min={today} max={maxDue} /></label>
      <label className={`${LABEL} sm:col-span-2`}>Texte que le salarié lit et signe
        <textarea name="body" rows={8} required maxLength={MAX_SIGNATURE_BODY} value={body} onChange={(e) => setBody(e.target.value)} className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-normal text-slate-900" />
      </label>
      <p className="text-xs text-slate-500 sm:col-span-2">Complétez ce qui est entre crochets avant l&apos;envoi. Le salarié signe ce texte tel quel ; il reste signé même si le contrat change ensuite.</p>
      <div className="sm:col-span-2"><Button type="submit" size="sm">Envoyer l&apos;attestation au salarié</Button></div>
    </FormulaireRetour>
  )
}
