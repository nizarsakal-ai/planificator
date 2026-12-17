"use client"
// Achats : import d'une facture fournisseur. Le fichier est lu (en-tête et lignes), l'utilisateur vérifie et corrige
// chaque valeur, choisit pour chaque ligne sa destination (dépense seule, stock, matériel), puis crée l'achat.
// Rien n'est enregistré avant « Créer l'achat » ; les valeurs lues ne sont que des propositions.
import { useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Loader2, Plus, Trash2 } from "@/components/icons/icones"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { ArticleOptions } from "@/components/stock/ArticleOptions"
import { confirmPurchaseImportAction, uploadPurchaseInvoiceAction, type ImportedLine } from "@/lib/actions/purchase-import.actions"
import { supplierOcrMetadata } from "@/lib/supplier-intake/ocr-metadata"
import { SUPPLIER_CATEGORIES } from "@/lib/accounting/c5/supplier-classification"

type Option = { id: string; name: string }
type ArticleOption = { id: string; reference: string | null; designation: string; unit: string }
interface Props { warehouses: Option[]; worksites: Option[]; articles: ArticleOption[]; equipmentEnabled: boolean; maxLines: number }

const SELECT = "h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
const emptyLine = (): ImportedLine => ({ designation: "", quantity: "", unitPrice: "", target: "" })
const emptyInvoice = { supplierName: "", siret: "", number: "", date: "", totalHT: "", vat: "", totalTTC: "", vatRate: "" }
const toNumber = (v: string) => { const n = Number(v.replace(/\s/g, "").replace(",", ".")); return Number.isFinite(n) ? n : null }
const euro = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" })

export function PurchaseImportForm({ warehouses, worksites, articles, equipmentEnabled, maxLines }: Props) {
  const router = useRouter()
  const [loading, setLoading] = useState(false)
  const [fileId, setFileId] = useState<string | null>(null)
  const [ocr, setOcr] = useState<Record<string, unknown> | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [v, setV] = useState(emptyInvoice)
  const [lines, setLines] = useState<ImportedLine[]>([emptyLine()])
  const [warehouseId, setWarehouseId] = useState(warehouses[0]?.id ?? "")
  const [worksiteId, setWorksiteId] = useState("")
  const set = (k: keyof typeof emptyInvoice) => (e: React.ChangeEvent<HTMLInputElement>) => setV((c) => ({ ...c, [k]: e.target.value }))
  const setLine = (i: number, k: keyof ImportedLine, value: string) => setLines((list) => list.map((l, j) => (j === i ? { ...l, [k]: value } : l)))

  const linesTotal = useMemo(() => lines.reduce((s, l) => { const q = toNumber(l.quantity), p = toNumber(l.unitPrice); return q !== null && p !== null ? s + q * p : s }, 0), [lines])
  const invoiceHT = toNumber(v.totalHT)
  const gap = invoiceHT !== null && lines.some((l) => l.designation) && Math.abs(invoiceHT - linesTotal) > 0.01

  async function onFile(file: File | undefined) {
    if (!file) return
    setLoading(true); setNotice(null)
    try {
      const fd = new FormData(); fd.append("file", file)
      const r = await uploadPurchaseInvoiceAction(fd)
      if (!r.ok) { toast.error(r.error); return }
      setFileId(r.fileId)
      const messages: string[] = []
      if (r.extraction) {
        const e = r.extraction
        const cents = (x: unknown) => (typeof x === "string" ? (Number(x) / 100).toFixed(2).replace(".", ",") : "")
        setOcr(e)
        setV((c) => ({
          supplierName: (e.supplier as string) ?? c.supplierName, siret: (e.siret as string) ?? c.siret, number: (e.invoiceNumber as string) ?? c.number, date: (e.date as string) ?? c.date,
          totalHT: cents(e.totalHTCents) || c.totalHT, vat: cents(e.vatCents) || c.vat, totalTTC: cents(e.totalTTCCents) || c.totalTTC,
          vatRate: typeof e.vatRateBp === "number" ? String(e.vatRateBp / 100).replace(".", ",") : c.vatRate,
        }))
      } else messages.push(r.extractionError ?? "En-tête non lu : saisissez les champs de la facture.")
      if (r.lines.length > 0) setLines(r.lines)
      else messages.push(r.linesError ?? "Aucune ligne lue : saisissez les lignes de l'achat.")
      setNotice(messages.length ? messages.join(" ") : null)
      toast.success(r.extraction?.source === "EINVOICE" ? "Facture électronique lue : en-tête et lignes repris des données jointes au PDF. Vérifiez avant de créer l'achat." : r.extraction || r.lines.length ? "Facture lue : vérifiez chaque valeur avant de créer l'achat." : "Fichier enregistré : saisie manuelle.")
    } catch { toast.error("Erreur serveur : fichier non traité.") } finally { setLoading(false) }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setLoading(true)
    try {
      const category = typeof ocr?.category === "string" && (SUPPLIER_CATEGORIES as readonly string[]).includes(ocr.category) ? ocr.category : undefined
      const r = await confirmPurchaseImportAction({
        invoice: { supplierName: v.supplierName, siret: v.siret || undefined, number: v.number, date: v.date, dueDate: "", totalHT: v.totalHT, vat: v.vat, totalTTC: v.totalTTC, vatRate: v.vatRate || undefined, category, fileId: fileId ?? undefined, ocr: supplierOcrMetadata(ocr) },
        warehouseId, worksiteId, lines,
      })
      if (!r.ok) { toast.error(r.error); return }
      const parts = [`Achat ${r.orderNumber} créé et reçu`, r.stockLines ? `${r.stockLines} ligne(s) entrée(s) en stock` : "aucune entrée en stock", r.equipmentCreated ? `${r.equipmentCreated} fiche(s) Matériel` : ""].filter(Boolean)
      if (r.equipmentFailed) toast.warning(`${r.equipmentFailed} fiche(s) Matériel non créée(s) : à ajouter dans Matériel.`)
      toast.success(`${parts.join(", ")}. Facture enregistrée, à valider en comptabilité.`)
      router.push(`/achats/${r.orderId}`)
      router.refresh()
    } catch { toast.error("Erreur serveur.") } finally { setLoading(false) }
  }

  if (warehouses.length === 0) return <Card><CardContent className="p-4 text-sm text-slate-600">Il faut au moins un dépôt actif pour recevoir un achat. Créez-le dans <Link className="underline" href="/stock">Stock</Link>.</CardContent></Card>

  return (
    <form onSubmit={submit} className="space-y-4">
      <Card><CardContent className="space-y-2 p-4 text-sm">
        <p className="font-medium text-slate-700">1. Facture du fournisseur (JPEG, PNG, WebP ou PDF, 10 Mo max)</p>
        <input type="file" aria-label="Fichier de la facture" accept="image/jpeg,image/png,image/webp,application/pdf" disabled={loading} onChange={(e) => void onFile(e.target.files?.[0])} />
        {fileId && <p className="text-xs text-green-700">Fichier enregistré.</p>}
        {loading && <p className="flex items-center gap-2 text-xs"><Loader2 className="h-3 w-3 animate-spin" /> Traitement…</p>}
        {notice && <p role="status" className="text-sm text-amber-800">{notice}</p>}
      </CardContent></Card>

      <Card><CardContent className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
        <p className="font-medium text-slate-700 sm:col-span-2 lg:col-span-4">2. Facture</p>
        <div className="sm:col-span-2"><Label htmlFor="pi-sn">Fournisseur *</Label><Input id="pi-sn" required maxLength={200} value={v.supplierName} onChange={set("supplierName")} /></div>
        <div><Label htmlFor="pi-si">SIRET</Label><Input id="pi-si" maxLength={20} value={v.siret} onChange={set("siret")} /></div>
        <div><Label htmlFor="pi-nu">N° de facture *</Label><Input id="pi-nu" required maxLength={64} value={v.number} onChange={set("number")} /></div>
        <div className="min-w-0"><Label htmlFor="pi-da">Date *</Label><Input id="pi-da" type="date" className="min-w-0 appearance-none" required value={v.date} onChange={set("date")} /></div>
        <div><Label htmlFor="pi-ht">Montant HT *</Label><Input id="pi-ht" inputMode="decimal" required value={v.totalHT} onChange={set("totalHT")} /></div>
        <div><Label htmlFor="pi-tv">TVA *</Label><Input id="pi-tv" inputMode="decimal" required value={v.vat} onChange={set("vat")} /></div>
        <div><Label htmlFor="pi-tt">TTC *</Label><Input id="pi-tt" inputMode="decimal" required value={v.totalTTC} onChange={set("totalTTC")} /></div>
      </CardContent></Card>

      <Card><CardContent className="space-y-3 p-4">
        <p className="text-sm font-medium text-slate-700">3. Lignes de l&apos;achat et destination</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><Label htmlFor="pi-wh">Dépôt de réception *</Label><select id="pi-wh" required className={SELECT} value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>{warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></div>
          <div><Label htmlFor="pi-ws">Chantier</Label><select id="pi-ws" className={SELECT} value={worksiteId} onChange={(e) => setWorksiteId(e.target.value)}><option value="">Sans chantier</option>{worksites.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></div>
        </div>
        <div className="space-y-2">
          {lines.map((l, i) => (
            <div key={i} className="grid gap-2 rounded-md border border-slate-200 p-2 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_2fr_auto]">
              <Input value={l.designation} maxLength={500} placeholder="Désignation" aria-label={`Désignation, ligne ${i + 1}`} onChange={(e) => setLine(i, "designation", e.target.value)} />
              <Input value={l.quantity} inputMode="decimal" placeholder="Quantité" aria-label={`Quantité, ligne ${i + 1}`} onChange={(e) => setLine(i, "quantity", e.target.value)} />
              <Input value={l.unitPrice} inputMode="decimal" placeholder="Prix unitaire HT (€)" aria-label={`Prix unitaire HT, ligne ${i + 1}`} onChange={(e) => setLine(i, "unitPrice", e.target.value)} />
              <select className={SELECT} value={l.target} aria-label={`Destination, ligne ${i + 1}`} onChange={(e) => setLine(i, "target", e.target.value)}>
                <option value="">Dépense seule (ni stock ni matériel)</option>
                <option value="new">Stock : créer l&apos;article</option>
                {equipmentEnabled && <option value="equipment">Matériel : une fiche par unité</option>}
                <ArticleOptions articles={articles} withOthers />
              </select>
              <Button type="button" variant="outline" size="icon" aria-label={`Supprimer la ligne ${i + 1}`} disabled={lines.length === 1} onClick={() => setLines((list) => list.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>
            </div>
          ))}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button type="button" variant="outline" disabled={lines.length >= maxLines} onClick={() => setLines((list) => [...list, emptyLine()])}><Plus className="h-4 w-4" /> Ajouter une ligne</Button>
          <p className="text-sm text-slate-600">Total des lignes : <span className="font-medium tabular-nums">{euro.format(linesTotal)}</span> HT</p>
        </div>
        {gap && <p role="status" className="text-sm text-amber-800">Le total des lignes diffère du montant HT de la facture ({euro.format(invoiceHT ?? 0)}) : vérifiez les quantités et les prix (frais de port, remises).</p>}
        <p className="text-xs text-slate-500">Un article du catalogue suivi à l&apos;unité (tente, sono…) crée aussi une fiche Matériel par unité reçue. La facture est enregistrée en attente dans Factures fournisseurs : sa validation comptable reste à faire.</p>
      </CardContent></Card>

      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" asChild><Link href="/achats">Annuler</Link></Button>
        <Button type="submit" disabled={loading}>{loading && <Loader2 className="h-4 w-4 animate-spin" />} Créer l&apos;achat et entrer en stock</Button>
      </div>
    </form>
  )
}
