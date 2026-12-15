"use client"
// Dépôt délégué de factures clients (SPEC-INVOICE-IMPORT-001 §12) : envoi des pièces une par une, puis correction de ses lignes.
// Aucune règle métier ici et aucun bouton de validation : l'import est validé par l'administrateur.
import { useState } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { FileText, Loader2, Upload } from "@/components/icons/icones"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { addInvoiceDepositFileAction, cancelInvoiceDepositAction, createInvoiceDepositAction, updateInvoiceDepositRowsAction } from "@/lib/actions/invoice-deposit.actions"
import { centsToEuros, eurosToCents } from "@/lib/invoice-import/format"
import type { DepositRow, DepositRowPatch } from "@/lib/invoice-import/deposit.service"

const ACCEPT = ".pdf,.jpg,.jpeg,.png,.webp"
// La plateforme d'hébergement limite la taille d'une requête.
const MAX_FILE_BYTES = 4 * 1024 * 1024

export function InvoiceDepositUpload({ batchId }: { batchId?: string }) {
  const router = useRouter()
  const [files, setFiles] = useState<File[]>([])
  const [progress, setProgress] = useState<string | null>(null)

  async function submit() {
    const tooBig = files.find((f) => f.size > MAX_FILE_BYTES)
    if (tooBig) { toast.error(`« ${tooBig.name} » dépasse 4 Mo.`); return }
    if (files.length === 0) { toast.error("Choisissez au moins un fichier."); return }
    setProgress("Préparation…")
    try {
      let id = batchId
      if (!id) {
        const created = await createInvoiceDepositAction()
        if (!created.ok) { toast.error(created.error); return }
        id = created.id
      }
      let failures = 0
      for (const [i, file] of files.entries()) {
        setProgress(`Lecture ${i + 1} / ${files.length} : ${file.name}`)
        const fd = new FormData(); fd.set("batchId", id); fd.set("file", file)
        const r = await addInvoiceDepositFileAction(fd)
        if (!r.ok) { failures++; toast.error(`${file.name} : ${r.error}`) } else r.warnings.forEach((w) => toast.warning(w))
      }
      if (failures === files.length) toast.error("Aucun fichier n’a pu être lu.")
      setFiles([])
      if (batchId) router.refresh(); else router.push(`/depot-factures-clients/${id}`)
    } catch { toast.error("Envoi impossible. Vérifiez la taille des fichiers et réessayez.") } finally { setProgress(null) }
  }

  return (
    <Card><CardContent className="space-y-4 p-4">
      <div>
        <Label htmlFor="deposit-files">{batchId ? "Ajouter des pièces à ce dépôt" : "Pièces à déposer"}</Label>
        <Input id="deposit-files" type="file" multiple accept={ACCEPT} onChange={(e) => setFiles(Array.from(e.target.files ?? []))} />
        <p className="mt-1 text-xs text-slate-500">PDF ou photos (JPEG, PNG, WebP). 4 Mo par fichier ; plusieurs fichiers possibles.</p>
      </div>
      <div className="flex items-center gap-3">
        <Button type="button" onClick={submit} disabled={progress !== null || files.length === 0}>{progress !== null ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />} {batchId ? "Ajouter" : "Déposer"}</Button>
        <span className="text-sm text-slate-500" aria-live="polite">{progress}</span>
      </div>
    </CardContent></Card>
  )
}

type Draft = { kind: DepositRow["kind"]; number: string; clientName: string; issueDate: string; dueDate: string; ht: string; vat: string; ttc: string; excluded: boolean }
const toDraft = (r: DepositRow): Draft => ({
  kind: r.kind, number: r.number, clientName: r.clientName, issueDate: r.issueDate ?? "", dueDate: r.dueDate ?? "",
  ht: centsToEuros(r.htCents), vat: centsToEuros(r.vatCents), ttc: centsToEuros(r.ttcCents), excluded: r.excluded,
})

export function InvoiceDepositRows({ batchId, version, rows }: { batchId: string; version: number; rows: DepositRow[] }) {
  const router = useRouter()
  const [drafts, setDrafts] = useState(() => new Map(rows.map((r) => [r.id, toDraft(r)])))
  const [dirty, setDirty] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [confirmCancel, setConfirmCancel] = useState(false)

  function edit(id: string, patch: Partial<Draft>) {
    setDrafts((m) => { const next = new Map(m); const d = next.get(id); if (d) next.set(id, { ...d, ...patch }); return next })
    setDirty((s) => new Set(s).add(id))
  }

  async function save() {
    const patches: DepositRowPatch[] = []
    for (const id of dirty) {
      const d = drafts.get(id)
      if (!d) continue
      const ht = eurosToCents(d.ht), vat = eurosToCents(d.vat), ttc = eurosToCents(d.ttc)
      if (ht === undefined || vat === undefined || ttc === undefined) { toast.error(`Montant illisible sur la pièce « ${d.number || "sans numéro"} ».`); return }
      patches.push({
        id, number: d.number.trim(), clientName: d.clientName.trim(), issueDate: d.issueDate || null, dueDate: d.dueDate || null,
        htCents: ht, vatCents: vat, ttcCents: ttc, excluded: d.excluded, ...(d.kind === "SUPPLIER" ? {} : { kind: d.kind }),
      })
    }
    if (patches.length === 0) return
    setBusy(true)
    try {
      const r = await updateInvoiceDepositRowsAction(batchId, version, patches)
      if (!r.ok) { toast.error(r.error); return }
      toast.success("Corrections enregistrées.")
      router.refresh()
    } finally { setBusy(false) }
  }

  async function cancel() {
    setBusy(true)
    try {
      const r = await cancelInvoiceDepositAction(batchId)
      if (!r.ok) { toast.error(r.error); return }
      toast.success("Dépôt annulé.")
      router.push("/depot-factures-clients")
    } finally { setBusy(false) }
  }

  if (rows.length === 0) return <Card><CardContent className="p-4 text-sm text-slate-500">Aucune pièce dans ce dépôt pour l’instant.</CardContent></Card>

  return (
    <div className="space-y-3">
      {rows.map((r) => {
        const d = drafts.get(r.id) ?? toDraft(r)
        const f = `dep-${r.id}`
        return (
          <Card key={r.id} className={d.excluded ? "opacity-60" : undefined}><CardContent className="space-y-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              {r.fileId
                ? <a className="inline-flex items-center gap-1 text-pf-primary-ink underline" href={`/depot-factures-clients/${batchId}/fichier/${r.fileId}`} target="_blank" rel="noopener noreferrer"><FileText className="h-4 w-4" />{r.fileName ?? "Pièce"}</a>
                : <span className="text-slate-500">{r.fileName ?? "Pièce"}</span>}
              <label className="flex items-center gap-2"><input type="checkbox" checked={d.excluded} onChange={(e) => edit(r.id, { excluded: e.target.checked })} /> Retirer du dépôt</label>
            </div>
            {r.notes.length > 0 && <ul className="list-disc space-y-0.5 pl-5 text-xs text-amber-700">{r.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div><Label htmlFor={`${f}-kind`}>Type</Label>
                <select id={`${f}-kind`} className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm" value={d.kind} onChange={(e) => edit(r.id, { kind: e.target.value as Draft["kind"] })}>
                  <option value="INVOICE">Facture client</option><option value="CREDIT_NOTE">Avoir client</option>
                  {d.kind === "SUPPLIER" && <option value="SUPPLIER">Facture fournisseur (non importée ici)</option>}
                </select></div>
              <div><Label htmlFor={`${f}-number`}>Numéro</Label><Input id={`${f}-number`} value={d.number} maxLength={64} autoComplete="off" onChange={(e) => edit(r.id, { number: e.target.value })} /></div>
              <div className="sm:col-span-2"><Label htmlFor={`${f}-client`}>Client</Label><Input id={`${f}-client`} value={d.clientName} maxLength={200} autoComplete="off" onChange={(e) => edit(r.id, { clientName: e.target.value })} /></div>
              <div><Label htmlFor={`${f}-issue`}>Date d’émission</Label><Input id={`${f}-issue`} type="date" value={d.issueDate} onChange={(e) => edit(r.id, { issueDate: e.target.value })} /></div>
              <div><Label htmlFor={`${f}-due`}>Date d’échéance</Label><Input id={`${f}-due`} type="date" value={d.dueDate} onChange={(e) => edit(r.id, { dueDate: e.target.value })} /></div>
              <div><Label htmlFor={`${f}-ht`}>Montant HT (€)</Label><Input id={`${f}-ht`} inputMode="decimal" value={d.ht} autoComplete="off" onChange={(e) => edit(r.id, { ht: e.target.value })} /></div>
              <div><Label htmlFor={`${f}-vat`}>TVA (€)</Label><Input id={`${f}-vat`} inputMode="decimal" value={d.vat} autoComplete="off" onChange={(e) => edit(r.id, { vat: e.target.value })} /></div>
              <div><Label htmlFor={`${f}-ttc`}>Montant TTC (€)</Label><Input id={`${f}-ttc`} inputMode="decimal" value={d.ttc} autoComplete="off" onChange={(e) => edit(r.id, { ttc: e.target.value })} /></div>
            </div>
          </CardContent></Card>
        )
      })}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" onClick={save} disabled={busy || dirty.size === 0}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} Enregistrer mes corrections</Button>
        {confirmCancel
          ? <><Button type="button" variant="destructive" onClick={cancel} disabled={busy}>Confirmer l’annulation</Button><Button type="button" variant="ghost" onClick={() => setConfirmCancel(false)} disabled={busy}>Garder le dépôt</Button></>
          : <Button type="button" variant="outline" onClick={() => setConfirmCancel(true)} disabled={busy}>Annuler ce dépôt</Button>}
      </div>
    </div>
  )
}
