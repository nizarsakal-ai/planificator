"use client"
// Saisie / vérification d'une facture fournisseur : import ou capture (caméra) du fichier, extraction OCR (si activée), champs avec confiance.
import { supplierOcrMetadata } from "@/lib/supplier-intake/ocr-metadata"
import { recordScanDeposit, todayInputDate, type ScanDeposit } from "@/lib/supplier-intake/scan-session"
import { classificationAfterOcr, suggestedExpenseAccountId } from "@/lib/accounting/c5/supplier-classification"
import type { SiretCandidate } from "@/lib/accounting/c5/ocr-provider"
import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Camera, CheckCircle2, Loader2 } from "@/components/icons/icones"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Card, CardContent } from "@/components/ui/card"
import { checkSupplierDuplicateAction, createSupplierInvoiceAction, updateSupplierInvoiceAction, uploadSupplierFileAction } from "@/lib/actions/accounting-c5.actions"

import { checkIntakeDuplicateAction, createIntakeInvoiceAction, updateIntakeInvoiceAction, uploadIntakeFileAction } from "@/lib/actions/supplier-intake.actions"

export interface SupplierFormValues { supplierName: string; siret: string; number: string; date: string; dueDate: string; totalHT: string; vat: string; totalTTC: string; vatRate: string; category: string; expenseAccountId: string; notes: string }
const CATS = [["", "—"], ["marchandises", "Marchandises"], ["services", "Prestations"], ["location", "Locations"], ["deplacement", "Déplacements"], ["honoraires", "Honoraires"], ["entretien", "Entretien"], ["carburant", "Carburant"], ["peage", "Péage"], ["restauration", "Restauration"], ["autre", "Autre"]]
const empty: SupplierFormValues = { supplierName: "", siret: "", number: "", date: new Date().toISOString().slice(0, 10), dueDate: "", totalHT: "", vat: "", totalTTC: "", vatRate: "20", category: "", expenseAccountId: "", notes: "" }

function Conf({ c }: { c?: number }) { if (c === undefined) return null; const pct = Math.round(c * 100); return <span className={`ml-1 text-[10px] ${pct >= 80 ? "text-green-700" : pct >= 50 ? "text-amber-700" : "text-red-700"}`} title="Confiance de l'extraction">{pct} %</span> }

export function SupplierInvoiceForm({ mode, invoiceId, initial, accounts, confidence = {}, fileId: initialFileId = null, fileMime = null, intake = false }: { intake?: boolean; mode: "create" | "edit"; invoiceId?: string; initial?: SupplierFormValues; accounts: { id: string; number: string; label: string }[]; confidence?: Record<string, number>; fileId?: string | null; fileMime?: string | null }) {
  const router = useRouter()
  const [fileProof, setFileProof] = useState<string>()
  const basePath = intake ? "/factures-fournisseurs" : "/comptabilite/fournisseurs"
  const [v, setV] = useState<SupplierFormValues>(initial ?? empty)
  const [conf, setConf] = useState<Record<string, number>>(confidence)
  const [fileId, setFileId] = useState<string | null>(initialFileId)
  const [ocr, setOcr] = useState<Record<string, unknown> | null>(null)
  // Valeurs déduites après lecture (SIRET de l'annuaire, HT/TVA calculés) : signalées, jamais validées d'office.
  const [estimated, setEstimated] = useState<string[]>([])
  const [eInvoice, setEInvoice] = useState(false)
  const [candidates, setCandidates] = useState<SiretCandidate[]>([])
  const [classificationEmpty, setClassificationEmpty] = useState(false)
  const [classificationNeedsReview, setClassificationNeedsReview] = useState(false)
  const [loading, setLoading] = useState(false)
  // Scans enchaînés (dépôt uniquement) : la page reste ouverte après soumission, le formulaire repart vierge.
  const [deposits, setDeposits] = useState<ScanDeposit[]>([])
  const [round, setRound] = useState(0)
  const cameraRef = useRef<HTMLInputElement>(null)
  const topRef = useRef<HTMLFormElement>(null)
  const set = (k: keyof SupplierFormValues) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => { const value = e.target.value; setV((current) => ({ ...current, [k]: value })) }
  void fileMime
  // Alerte doublon dès la saisie (après lecture OCR ou frappe) : même numéro qu'une facture déjà validée, pour le même fournisseur
  // ou pour le même montant TTC.
  // Purement informative : la validation refuse de toute façon un second exemplaire.
  const [duplicate, setDuplicate] = useState<{ href: string | null } | null>(null)
  useEffect(() => {
    const number = v.number.trim(), supplierName = v.supplierName.trim(), siret = v.siret.trim(), totalTTC = v.totalTTC.trim()
    if (!number || !supplierName) { setDuplicate(null); return }
    let live = true
    const timer = setTimeout(() => {
      const probe = { number, supplierName, ...(siret ? { siret } : {}), ...(totalTTC ? { totalTTC } : {}), ...(invoiceId ? { excludeId: invoiceId } : {}) }
      const check = intake
        ? checkIntakeDuplicateAction(probe).then((r) => (r.duplicate ? { href: null } : null))
        : checkSupplierDuplicateAction(probe).then((r) => (r.duplicateOf ? { href: `/comptabilite/fournisseurs/${encodeURIComponent(r.duplicateOf)}` } : null))
      check.then((d) => { if (live) setDuplicate(d) }).catch(() => { if (live) setDuplicate(null) })
    }, 400)
    return () => { live = false; clearTimeout(timer) }
  }, [v.number, v.supplierName, v.siret, v.totalTTC, invoiceId, intake])

  async function onFile(file: File | undefined) {
    if (!file) return
    setLoading(true)
    try {
      const fd = new FormData(); fd.append("file", file)
      const r = await (intake ? uploadIntakeFileAction(fd) : uploadSupplierFileAction(fd))
      if (!r.ok) { toast.error(r.error); return }
      setFileId(r.fileId)
      if ("fileProof" in r && typeof r.fileProof === "string") setFileProof(r.fileProof)
      if (r.extraction) {
        const e = r.extraction as Record<string, unknown>
        const cents = (x: unknown) => (typeof x === "string" ? (Number(x) / 100).toFixed(2) : "")
        const suggestion = classificationAfterOcr(e, accounts)
        setClassificationNeedsReview(suggestion.needsReview)
        setClassificationEmpty(!suggestion.category)
        setV((current) => ({ ...current, supplierName: (e.supplier as string) ?? current.supplierName, siret: (e.siret as string) ?? "", number: (e.invoiceNumber as string) ?? current.number, date: (e.date as string) ?? current.date, totalHT: cents(e.totalHTCents) || current.totalHT, vat: cents(e.vatCents) || current.vat, totalTTC: cents(e.totalTTCCents) || current.totalTTC, vatRate: typeof e.vatRateBp === "number" ? String(e.vatRateBp / 100) : current.vatRate, category: suggestion.category, expenseAccountId: suggestion.expenseAccountId }))
        setConf(suggestion.needsReview ? { ...((e.confidence as Record<string, number>) ?? {}), category: 0 } : (e.confidence as Record<string, number>) ?? {}); setOcr(e)
        setEstimated(Array.isArray(e.estimated) ? (e.estimated as string[]) : []); setCandidates(Array.isArray(e.siretCandidates) ? (e.siretCandidates as SiretCandidate[]) : [])
        setEInvoice(e.source === "EINVOICE")
        toast.success(e.source === "EINVOICE" ? "Facture électronique lue : champs repris des données jointes au PDF. Vérifiez avant validation." : "Champs extraits : vérifiez chaque valeur avant validation.")
      } else toast.info(r.extractionError ?? "Fichier enregistré : saisissez les champs manuellement.")
    } catch { toast.error("Erreur serveur : fichier non traité.") } finally { setLoading(false) }
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setLoading(true)
    try {
      const payload = { ...v, category: v.category || undefined, expenseAccountId: v.expenseAccountId || undefined, siret: v.siret || undefined, dueDate: v.dueDate || "", vatRate: v.vatRate || undefined, notes: v.notes || undefined }
      if (mode === "create") {
        const data = { ...payload, fileId: fileId ?? undefined, ocr: supplierOcrMetadata(ocr) }
        const r = await (intake ? createIntakeInvoiceAction(data, fileProof) : createSupplierInvoiceAction(data))
        if (!r.ok) { toast.error(r.error); return }
        toast.success("Facture fournisseur enregistrée (à valider).")
        if (intake) { setDeposits((list) => recordScanDeposit(list, r.id, v.supplierName, v.number))
          setV({ ...empty, date: todayInputDate() }); setConf({}); setFileId(null); setFileProof(undefined); setOcr(null); setEstimated([]); setCandidates([])
          setClassificationEmpty(false); setClassificationNeedsReview(false); setDuplicate(null); setRound((n) => n + 1)
          topRef.current?.scrollIntoView({ block: "start" })
        } else router.push(`${basePath}/${r.id}`)
      } else {
        const r = await (intake ? updateIntakeInvoiceAction(invoiceId, payload) : updateSupplierInvoiceAction(invoiceId, payload))
        if (!r.ok) { toast.error(r.error); return }
        toast.success("Facture mise à jour.")
      }
      router.refresh()
    } catch { toast.error("Erreur serveur.") } finally { setLoading(false) }
  }
  return (
    <form ref={topRef} onSubmit={submit} className="scroll-mt-24 space-y-4">
      {deposits.length > 0 && <Card className="border-green-300 bg-green-50"><CardContent className="space-y-3 p-4 text-sm" role="status">
        <p className="flex items-start gap-2 font-medium text-green-900"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /><span>{deposits.length === 1 ? "1 facture déposée" : `${deposits.length} factures déposées`} pendant cette séance. Dernière : <Link className="underline" href={`${basePath}/${deposits[0].id}`}>{deposits[0].label}</Link></span></p>
        <Button type="button" size="lg" className="w-full sm:w-auto" disabled={loading} onClick={() => cameraRef.current?.click()}><Camera className="h-4 w-4" aria-hidden="true" /> Scanner un autre document</Button>
        {deposits.length > 1 && <ul className="space-y-1 text-xs text-green-900">{deposits.slice(1).map((d) => <li key={d.id}><Link className="underline" href={`${basePath}/${d.id}`}>{d.label}</Link></li>)}</ul>}
      </CardContent></Card>}
      {mode === "create" && <Card key={round}><CardContent className="space-y-2 p-4 text-sm">
        <p className="font-medium text-slate-700">1. Fichier de la facture (JPEG, PNG, WebP ou PDF, 10 Mo max)</p>
        <div className="flex flex-wrap gap-3"><label className="flex flex-col gap-1 text-xs">Importer<input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" disabled={loading} onChange={(e) => void onFile(e.target.files?.[0])} /></label><label className="flex flex-col gap-1 text-xs">Scanner (caméra)<input ref={cameraRef} type="file" accept="image/*" capture="environment" disabled={loading} onChange={(e) => void onFile(e.target.files?.[0])} /></label></div>
        {fileId && <p className="text-xs text-green-700">Fichier enregistré.</p>}
        {eInvoice && <p role="status" className="text-xs text-green-700">Facture électronique (Factur-X) : fournisseur, numéro, dates et montants lus dans les données jointes, sans lecture automatique. La nature de l’achat reste à choisir.</p>}{loading && <p className="flex items-center gap-2 text-xs"><Loader2 className="h-3 w-3 animate-spin" /> Traitement…</p>}
      </CardContent></Card>}
      <Card><CardContent className="grid gap-3 p-4 sm:grid-cols-2">
        <div><Label htmlFor="sn">Fournisseur *<Conf c={conf.supplier} /></Label><Input id="sn" required value={v.supplierName} onChange={set("supplierName")} /></div>
        <div><Label htmlFor="si">SIRET (14 chiffres)<Conf c={conf.siret} /></Label><Input id="si" value={v.siret} onChange={(e) => { setEstimated((list) => list.filter((f) => f !== "siret")); set("siret")(e) }} /></div>
        {estimated.includes("siret") && <p role="status" className="sm:col-span-2 text-sm text-amber-800">SIRET absent de la pièce : trouvé dans l’annuaire des entreprises (Sirene) d’après le nom et le code postal. À vérifier.</p>}
        {candidates.length > 0 && <div role="group" aria-label="Établissements possibles" className="sm:col-span-2 space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          <p>SIRET absent de la pièce. {candidates.length === 1 ? "Un établissement correspond" : "Plusieurs établissements correspondent"} dans l’annuaire des entreprises : choisissez le bon ou saisissez le SIRET.</p>
          <ul className="space-y-2">{candidates.map((c) => <li key={c.siret} className="flex flex-wrap items-center justify-between gap-2"><span className="min-w-0 break-words"><span className="font-medium">{c.name || "Établissement"}</span>{c.address ? ` — ${c.address}` : ""} <span className="whitespace-nowrap text-xs">({c.siret})</span></span><Button type="button" size="sm" variant="outline" onClick={() => { setV((current) => ({ ...current, siret: c.siret })); setCandidates([]) }}>Utiliser ce SIRET</Button></li>)}</ul>
        </div>}
        <div><Label htmlFor="nu">N° de facture *<Conf c={conf.invoiceNumber} /></Label><Input id="nu" required value={v.number} onChange={set("number")} /></div>
        {duplicate && <p role="alert" className="sm:col-span-2 rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900">Doublon : une facture déjà validée porte ce numéro (même fournisseur, ou même montant TTC). Elle ne pourra pas être validée une seconde fois.{duplicate.href && <> <a className="underline" href={duplicate.href}>Voir la facture validée</a></>}</p>}
        <div className="min-w-0"><Label htmlFor="da">Date *<Conf c={conf.date} /></Label><Input id="da" type="date" className="min-w-0 appearance-none" required value={v.date} onChange={set("date")} /></div>
        <div className="min-w-0"><Label htmlFor="du">Échéance</Label><Input id="du" type="date" className="min-w-0 appearance-none" value={v.dueDate} onChange={set("dueDate")} /></div>
        <div><Label htmlFor="vr">Taux de TVA (%)<Conf c={conf.vatRate} /></Label><Input id="vr" value={v.vatRate} onChange={set("vatRate")} /></div>
        <div><Label htmlFor="ht">Montant HT *<Conf c={conf.amountHT} /></Label><Input id="ht" inputMode="decimal" required value={v.totalHT} onChange={set("totalHT")} /></div>
        <div><Label htmlFor="tv">TVA *<Conf c={conf.vatAmount} /></Label><Input id="tv" inputMode="decimal" required value={v.vat} onChange={set("vat")} /></div>
        <div><Label htmlFor="tt">TTC *<Conf c={conf.amountTTC} /></Label><Input id="tt" inputMode="decimal" required value={v.totalTTC} onChange={set("totalTTC")} /></div>
        {estimated.includes("amounts") && <p role="status" className="sm:col-span-2 text-sm text-amber-800">{estimated.includes("vatRate") ? "La pièce n’affiche qu’un total TTC : HT et TVA sont calculés au taux de 10 % (restauration). Estimation à vérifier : les boissons alcoolisées relèvent de 20 %." : "La pièce n’affiche qu’un total TTC : HT et TVA sont calculés à partir du taux imprimé. À vérifier."}</p>}
        <div><Label htmlFor="ca">Catégorie<Conf c={conf.category} /></Label><select id="ca" value={v.category} onChange={(e) => { const category = e.target.value; setClassificationEmpty(false); setClassificationNeedsReview(false); setConf((current) => { const { category: _category, ...rest } = current; return rest }); setV((current) => ({ ...current, category, expenseAccountId: !current.expenseAccountId || current.expenseAccountId === suggestedExpenseAccountId(current.category, accounts) ? suggestedExpenseAccountId(category, accounts) : current.expenseAccountId })) }} className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm">{CATS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
        <div className="sm:col-span-2"><Label htmlFor="ac">Compte de charge (modifiable)</Label><select id="ac" value={v.expenseAccountId} onChange={set("expenseAccountId")} className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm"><option value="">{v.category === "restauration" ? "— Choisissez un compte —" : "— Selon la catégorie —"}</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.number} {a.label}</option>)}</select></div>
        {classificationEmpty && <p role="status" className="sm:col-span-2 text-sm text-amber-800">Aucune classification extraite : renseignez la catégorie et le compte de charge manuellement.</p>}
        <p role="status" className="sm:col-span-2 text-sm text-amber-800">{classificationNeedsReview ? "Nature de l’achat incertaine : Autre / achats non stockés est une proposition provisoire. Corrigez la catégorie et le compte avant toute validation." : ""}</p>
        {v.category === "restauration" && v.expenseAccountId && <p role="status" className="sm:col-span-2 text-sm text-amber-800">Compte proposé pour la restauration : à vérifier selon le contexte du repas. Vous pouvez le modifier ; sa confirmation sera obligatoire lors de « Valider et comptabiliser ».</p>}
        {v.category && !v.expenseAccountId && <p role="status" className="sm:col-span-2 text-sm text-amber-800">{v.category === "restauration" ? "Restauration reconnue : choisissez le compte adapté au contexte du repas. Aucun compte n’est imposé ; votre choix devra être confirmé avant comptabilisation." : "Le compte suggéré est absent du plan actif de cette société. Sélectionnez un compte disponible."}</p>}
        <p className="sm:col-span-2 text-xs text-slate-500">La catégorie et le compte suggérés sont à vérifier et restent modifiables. Si aucun compte correspondant n’est disponible, sélectionnez un compte de charge.</p>
        <div className="sm:col-span-2"><Label htmlFor="no">Notes</Label><Input id="no" maxLength={1000} value={v.notes} onChange={set("notes")} /></div>
      </CardContent></Card>
      <div className="flex justify-end gap-2"><Button type="button" variant="outline" onClick={() => router.back()}>Annuler</Button><Button type="submit" disabled={loading}>{loading && <Loader2 className="h-4 w-4 animate-spin" />} {mode === "create" ? (intake ? "Soumettre à validation" : "Enregistrer (à valider)") : "Enregistrer les corrections"}</Button></div>
    </form>
  )
}
