"use client"
import { useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { AlertTriangle, CheckCircle2, Loader2, Upload, XCircle } from "@/components/icons/icones"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { convertBankFileAction, importBankStatementAction } from "@/lib/actions/accounting-c5.actions"
import { formatEuro } from "@/lib/billing/money"

const ACCEPT = ".pdf,.csv,.tsv,.txt,.xlsx,.xls,.ofx,.qfx,.qif,.xml,.sta,.mt940,.940,.html,.htm,.jpg,.jpeg,.png,.webp"
const MAX_FILES = 50
const MAX_FILE_BYTES = 10 * 1024 * 1024

type Mapping = { date: number; label: number; amount?: number; debit?: number; credit?: number; reference?: number; bankId?: number; headerRows: number }
type Converted = Extract<Awaited<ReturnType<typeof convertBankFileAction>>, { ok: true }>
/** reading : lecture en cours · ready : prêt à importer · manual : colonnes à régler (fichier seul) · error : illisible · done / failed : résultat de l'import */
type Status = "reading" | "ready" | "manual" | "error" | "importing" | "done" | "failed"
type Item = { id: number; name: string; status: Status; message?: string; conv?: Converted }

const amountMode = (m: Mapping) => (m.amount !== undefined ? "amount" : "debitcredit") as "amount" | "debitcredit"
const finalMapping = (m: Mapping, mode: "amount" | "debitcredit"): Mapping => (mode === "amount" ? { ...m, debit: undefined, credit: undefined } : { ...m, amount: undefined })

function Sel({ k, label, optional, header, mapping, onChange }: { k: keyof Mapping; label: string; optional?: boolean; header: string[]; mapping: Mapping; onChange: (m: Mapping) => void }) {
  return (
    <label className="flex flex-col gap-1 text-xs">{label}<select value={mapping[k] !== undefined ? String(mapping[k]) : ""} onChange={(e) => onChange({ ...mapping, [k]: e.target.value === "" ? undefined : Number(e.target.value) })} className="h-8 rounded-md border border-input bg-background px-2 text-xs">{optional && <option value="">—</option>}{header.map((h, i) => <option key={i} value={i}>{h || `colonne ${i + 1}`}</option>)}</select></label>
  )
}

function StatusIcon({ status }: { status: Status }) {
  if (status === "reading" || status === "importing") return <Loader2 className="h-4 w-4 animate-spin text-slate-500" />
  if (status === "ready" || status === "done") return <CheckCircle2 className={`h-4 w-4 ${status === "done" ? "text-emerald-600" : "text-slate-400"}`} />
  if (status === "manual") return <AlertTriangle className="h-4 w-4 text-amber-600" />
  return <XCircle className="h-4 w-4 text-red-600" />
}

type ImportResult = Extract<Awaited<ReturnType<typeof importBankStatementAction>>, { ok: true }>
function resultText(r: ImportResult): string {
  return `${r.imported} nouvelle(s) opération(s) importée(s)${r.duplicates ? `, ${r.duplicates} doublon(s) certain(s) ignoré(s)` : ""}${r.collisions ? `, ${r.collisions} opération(s) déjà présente(s) dans un autre relevé : enregistrée(s) en attente, à confirmer comme doublons ou non` : ""}${r.invalid.length ? `, ${r.invalid.length} ligne(s) invalide(s)` : ""}${r.fuelRecorded ? `. ${r.fuelRecorded} plein(s) de carte camion ajouté(s) aux véhicules, à valider` : ""}.`
}

export function BankImportDialog() {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [items, setItems] = useState<Item[]>([])
  // Réglage manuel des colonnes : proposé quand UN seul fichier est déposé.
  const [mapping, setMapping] = useState<Mapping | null>(null)
  const [mode, setMode] = useState<"amount" | "debitcredit">("amount")
  const nextId = useRef(1)
  const patch = (id: number, p: Partial<Item>) => setItems((list) => list.map((it) => (it.id === id ? { ...it, ...p } : it)))

  async function onFiles(list: FileList | null) {
    const files = Array.from(list ?? [])
    if (files.length === 0) return
    if (files.length > MAX_FILES) { toast.error(`Trop de fichiers (${files.length}, maximum ${MAX_FILES} à la fois).`); return }
    const fresh: Item[] = files.map((f) => ({ id: nextId.current++, name: f.name, status: "reading" }))
    setItems(fresh); setMapping(null); setBusy(true)
    try {
      // Lecture fichier par fichier : chaque relevé est analysé dès son dépôt, sans autre action.
      for (let i = 0; i < files.length; i++) {
        const file = files[i], id = fresh[i].id
        if (file.size > MAX_FILE_BYTES) { patch(id, { status: "error", message: "Fichier trop volumineux (10 Mo maximum)." }); continue }
        try {
          const form = new FormData(); form.set("file", file)
          const r = await convertBankFileAction(form)
          if (!r.ok) { patch(id, { status: "error", message: r.error }); continue }
          patch(id, { status: r.autoReady ? "ready" : "manual", conv: r, message: r.autoReady ? undefined : "Colonnes non reconnues : importez ce fichier seul pour les régler." })
          if (files.length === 1) { setMapping(r.mapping); setMode(amountMode(r.mapping)) }
        } catch { patch(id, { status: "error", message: "Lecture du fichier impossible." }) }
      }
    } finally { setBusy(false) }
  }

  async function importOne(it: Item, m: Mapping): Promise<ImportResult | null> {
    const c = it.conv!
    patch(it.id, { status: "importing" })
    try {
      const r = await importBankStatementAction({ text: c.text, fileName: c.fileName, mapping: m, ...(c.sourceSha256 ? { sourceSha256: c.sourceSha256 } : {}) })
      if (!r.ok) { patch(it.id, { status: "failed", message: r.error }); return null }
      patch(it.id, { status: "done", message: resultText(r) }); return r
    } catch { patch(it.id, { status: "failed", message: "Erreur serveur : import non effectué." }); return null }
  }

  async function submitSingle() {
    const it = items[0]
    if (!it?.conv || !mapping) return
    setBusy(true)
    try {
      const r = await importOne(it, finalMapping(mapping, mode))
      if (!r) { toast.error("Import non effectué : voir le détail."); return }
      toast.success(resultText(r)); setOpen(false); setItems([]); setMapping(null); router.refresh()
    } finally { setBusy(false) }
  }

  async function submitAll() {
    const todo = items.filter((it) => it.status === "ready" && it.conv)
    if (todo.length === 0) return
    setBusy(true)
    let ok = 0, imported = 0, duplicates = 0, collisions = 0
    try {
      for (const it of todo) {
        const r = await importOne(it, finalMapping(it.conv!.mapping, amountMode(it.conv!.mapping)))
        if (r) { ok++; imported += r.imported; duplicates += r.duplicates; collisions += r.collisions }
      }
      const failed = todo.length - ok
      const text = `${ok} relevé(s) importé(s) sur ${todo.length} : ${imported} nouvelle(s) opération(s)${duplicates ? `, ${duplicates} doublon(s) ignoré(s)` : ""}${collisions ? `, ${collisions} déjà présente(s) à confirmer comme doublons ou non` : ""}.`
      if (failed > 0) toast.warning(`${text} ${failed} relevé(s) non importé(s) : voir le détail.`); else toast.success(text)
      router.refresh()
    } finally { setBusy(false) }
  }

  const single = items.length === 1 ? items[0] : null
  const ready = items.filter((it) => it.status === "ready")
  const reading = items.some((it) => it.status === "reading")
  const total = ready.reduce((acc, it) => ({ count: acc.count + (it.conv?.summary?.count ?? 0), debit: acc.debit + BigInt(it.conv?.summary?.debitCents ?? "0"), credit: acc.credit + BigInt(it.conv?.summary?.creditCents ?? "0") }), { count: 0, debit: BigInt(0), credit: BigInt(0) })

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!busy) { setOpen(o); if (!o) { setItems([]); setMapping(null) } } }}>
      <DialogTrigger asChild><Button variant="outline"><Upload className="h-4 w-4" /> Importer des relevés</Button></DialogTrigger>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogHeader><DialogTitle>Importer des relevés bancaires</DialogTitle></DialogHeader>
        <p className="text-xs text-slate-500">Sélectionnez un ou plusieurs relevés à la fois (jusqu’à {MAX_FILES}) : PDF (recommandé), CSV, Excel (.xlsx), OFX/QFX, QIF, CAMT.053, MT940 ou photo — 10 Mo maximum par fichier. Chaque fichier est lu automatiquement.</p>
        <input type="file" multiple accept={ACCEPT} disabled={busy} onChange={(e) => { void onFiles(e.target.files); e.target.value = "" }} className="text-sm" />

        {items.length > 1 && (
          <div className="space-y-3 text-sm">
            <div className="max-h-72 overflow-auto rounded border">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-left"><tr><th className="px-2 py-1.5">Fichier</th><th className="px-2 py-1.5 text-right">Opérations</th><th className="px-2 py-1.5 text-right">Débits</th><th className="px-2 py-1.5 text-right">Crédits</th></tr></thead>
                <tbody>
                  {items.map((it) => (
                    <tr key={it.id} className="border-t align-top">
                      <td className="px-2 py-1.5">
                        <div className="flex items-start gap-2"><span className="mt-0.5 shrink-0"><StatusIcon status={it.status} /></span><span className="break-all font-medium">{it.name}</span></div>
                        {it.status === "reading" && <div className="pl-6 text-slate-500">Lecture…</div>}
                        {it.message && <div className={`pl-6 ${it.status === "done" ? "text-emerald-700" : it.status === "manual" ? "text-amber-700" : "text-red-700"}`}>{it.message}</div>}
                        {it.status === "ready" && it.conv?.summary && it.conv.summary.invalid > 0 && <div className="pl-6 text-amber-700">{it.conv.summary.invalid} ligne(s) illisible(s) seront ignorées.</div>}
                      </td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{it.conv?.summary?.count ?? "—"}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{it.conv?.summary ? formatEuro(BigInt(it.conv.summary.debitCents)) : "—"}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{it.conv?.summary ? formatEuro(BigInt(it.conv.summary.creditCents)) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
                {ready.length > 0 && <tfoot className="border-t bg-slate-50 font-medium"><tr><td className="px-2 py-1.5">{ready.length} relevé(s) prêt(s) à importer</td><td className="px-2 py-1.5 text-right tabular-nums">{total.count}</td><td className="px-2 py-1.5 text-right tabular-nums">{formatEuro(total.debit)}</td><td className="px-2 py-1.5 text-right tabular-nums">{formatEuro(total.credit)}</td></tr></tfoot>}
              </table>
            </div>
            <p className="text-xs text-slate-600">Comparez les totaux avec vos relevés. Un relevé déjà importé ou une opération déjà présente sont ignorés (aucun doublon).</p>
            <div className="flex justify-end gap-2"><Button variant="outline" disabled={busy} onClick={() => { setOpen(false); setItems([]) }}>Fermer</Button><Button disabled={busy || reading || ready.length === 0} onClick={() => void submitAll()}>{busy && !reading ? <Loader2 className="h-4 w-4 animate-spin" /> : null} {ready.length > 0 ? `Importer ${ready.length} relevé(s)` : items.some((it) => it.status === "done") ? "Import terminé" : "Importer"}</Button></div>
          </div>
        )}

        {single && single.status === "reading" && <p className="flex items-center gap-2 text-sm"><Loader2 className="h-4 w-4 animate-spin" /> Lecture du relevé… (jusqu’à une minute pour un PDF scanné)</p>}
        {single && (single.status === "error" || single.status === "failed") && <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{single.message}</p>}
        {single?.conv && mapping && single.status !== "error" && (
          <div className="space-y-3 text-sm">
            {single.conv.summary && <p className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 font-medium">{single.conv.summary.count} opération(s) détectée(s) — débits : {formatEuro(BigInt(single.conv.summary.debitCents))} — crédits : {formatEuro(BigInt(single.conv.summary.creditCents))}</p>}
            {single.conv.note && <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">{single.conv.note}</p>}
            <p className="text-slate-600">Vérifiez la correspondance des colonnes. Un relevé déjà importé ou une ligne déjà présente sont ignorés (aucun doublon).</p>
            <div className="flex gap-3"><label className="flex items-center gap-1"><input type="radio" checked={mode === "amount"} onChange={() => setMode("amount")} /> Colonne montant signé</label><label className="flex items-center gap-1"><input type="radio" checked={mode === "debitcredit"} onChange={() => setMode("debitcredit")} /> Colonnes débit / crédit</label></div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Sel k="date" label="Date" header={single.conv.header} mapping={mapping} onChange={setMapping} /><Sel k="label" label="Libellé" header={single.conv.header} mapping={mapping} onChange={setMapping} />
              {mode === "amount" ? <Sel k="amount" label="Montant" header={single.conv.header} mapping={mapping} onChange={setMapping} /> : <><Sel k="debit" label="Débit" header={single.conv.header} mapping={mapping} onChange={setMapping} /><Sel k="credit" label="Crédit" header={single.conv.header} mapping={mapping} onChange={setMapping} /></>}
              <Sel k="reference" label="Référence" optional header={single.conv.header} mapping={mapping} onChange={setMapping} /><Sel k="bankId" label="Identifiant bancaire (unique, recommandé)" optional header={single.conv.header} mapping={mapping} onChange={setMapping} />
            </div>
            <div className="max-h-56 overflow-auto rounded border"><table className="w-full text-xs"><thead className="bg-slate-50"><tr>{single.conv.header.map((h, i) => <th key={i} className="px-2 py-1 text-left">{h}</th>)}</tr></thead><tbody>{single.conv.sample.map((r, i) => <tr key={i} className="border-t">{r.map((c, j) => <td key={j} className="px-2 py-1">{c}</td>)}</tr>)}</tbody></table></div>
            <div className="flex justify-end gap-2"><Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>Annuler</Button><Button disabled={busy} onClick={() => void submitSingle()}>Importer</Button></div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
