"use client"
// Heures RH, lot 28 : envoi d'un document à signer depuis la page des signatures. Le responsable choisit le salarié,
// la nature (attestation, contrat ou avenant) puis, pour une attestation, un modèle rempli avec la fiche du salarié.
// Le serveur revérifie tout : société de la session, contrat du salarié, nature, longueurs, une demande en attente au plus.
import { useState } from "react"
import { requestSignatureAction } from "@/lib/actions/hr-staff.actions"
import { ATTESTATION_TEMPLATES, CONTRACT_KINDS, MAX_SIGNATURE_BODY, SIGNATURE_KIND_LABEL, fillAttestation } from "@/lib/hr-hours/staff.core"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { SELECT_CLASS } from "@/components/stock/StockFlash"
import { FormulaireRetour } from "@/components/crm/RetourFormulaire"

const LABEL = "grid min-w-0 grid-cols-1 gap-1 text-sm font-medium text-slate-700"
export interface SignatureRecipient { contractId: string; name: string; jobTitle: string }

export function SignatureSendForm({ recipients, company, date, today, maxDue }: { recipients: SignatureRecipient[]; company: string; date: string; today: string; maxDue: string }) {
  const first = ATTESTATION_TEMPLATES[0]
  const [contractId, setContractId] = useState(recipients[0]?.contractId ?? "")
  const [kind, setKind] = useState("ATTESTATION")
  const [template, setTemplate] = useState(first.key)
  const [edited, setEdited] = useState(false)
  const varsOf = (id: string) => {
    const r = recipients.find((x) => x.contractId === id)
    return { employee: r?.name ?? "", jobTitle: r?.jobTitle ?? "", company, date }
  }
  const textOf = (key: string, id: string) => fillAttestation((ATTESTATION_TEMPLATES.find((t) => t.key === key) ?? first).text, varsOf(id))
  const [title, setTitle] = useState(first.title)
  const [body, setBody] = useState(textOf(first.key, recipients[0]?.contractId ?? ""))
  const attestation = kind === "ATTESTATION"

  const pickRecipient = (id: string) => {
    setContractId(id)
    // Le texte suit le salarié choisi tant que le responsable ne l'a pas retouché.
    if (attestation && !edited) setBody(textOf(template, id))
  }
  const pickTemplate = (key: string) => {
    const t = ATTESTATION_TEMPLATES.find((x) => x.key === key) ?? first
    setTemplate(t.key)
    setTitle(t.title)
    setBody(textOf(t.key, contractId))
    setEdited(false)
  }
  const pickKind = (k: string) => {
    setKind(k)
    if (k === "ATTESTATION") pickTemplate(template)
    else { setTitle(""); setBody(""); setEdited(false) }
  }

  return (
    <FormulaireRetour action={requestSignatureAction} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <label className={LABEL}>Salarié
        <select name="contractId" required value={contractId} onChange={(e) => pickRecipient(e.target.value)} className={SELECT_CLASS}>
          {recipients.map((r) => <option key={r.contractId} value={r.contractId}>{r.name}</option>)}
        </select>
      </label>
      <label className={LABEL}>Nature
        <select name="kind" required value={kind} onChange={(e) => pickKind(e.target.value)} className={SELECT_CLASS}>
          <option value="ATTESTATION">{SIGNATURE_KIND_LABEL.ATTESTATION}</option>
          {CONTRACT_KINDS.map((k) => <option key={k} value={k}>{SIGNATURE_KIND_LABEL[k]}</option>)}
        </select>
      </label>
      {attestation ? (
        <label className={LABEL}>Modèle
          <select value={template} onChange={(e) => pickTemplate(e.target.value)} className={SELECT_CLASS}>
            {ATTESTATION_TEMPLATES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
          </select>
        </label>
      ) : <span className="hidden lg:block" />}
      <label className={LABEL}>À signer au plus tard le (facultatif)<Input name="dueDate" type="date" min={today} max={maxDue} /></label>
      <label className={`${LABEL} sm:col-span-1 lg:col-span-2`}>Titre{attestation ? "" : " (facultatif)"}
        <Input name="title" maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} placeholder={attestation ? "Attestation de remise de matériel" : "Avenant : passage à 39 h"} />
      </label>
      <label className={`${LABEL} sm:col-span-2 lg:col-span-3`}>{attestation ? "Texte que le salarié lit et signe" : "Texte du contrat ou de l'avenant (facultatif)"}
        <textarea name="body" rows={attestation ? 8 : 5} required={attestation} maxLength={MAX_SIGNATURE_BODY} value={body}
          onChange={(e) => { setBody(e.target.value); setEdited(true) }}
          className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-normal text-slate-900"
          placeholder={attestation ? "" : "Collez ici le texte que le salarié doit lire. Les termes de son contrat sont toujours joints."} />
      </label>
      <p className="text-xs text-slate-500 sm:col-span-2 lg:col-span-3">
        {attestation
          ? "Complétez ce qui est entre crochets avant l'envoi. Le salarié signe ce texte tel quel ; il reste signé même si le contrat change ensuite."
          : "Les termes du contrat du salarié sont joints automatiquement. Si le contrat change ensuite, la signature sera à refaire."}
      </p>
      <div className="sm:col-span-2 lg:col-span-3"><Button type="submit">Envoyer au salarié</Button></div>
    </FormulaireRetour>
  )
}
