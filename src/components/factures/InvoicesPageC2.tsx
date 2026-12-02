// Liste des factures — facturation complète (Lot C2). Rendue par src/app/(dashboard)/factures/page.tsx quand le drapeau est actif.
import Link from "next/link"
import { FileText, Plus, Settings, Upload } from "lucide-react"
import { prisma } from "@/lib/prisma"
import type { BillingContext } from "@/lib/billing/access"
import { invoiceSummary, listInvoices, todayUtc } from "@/lib/billing/invoices/invoice-queries"
import { invoiceFiltersFromParams } from "@/lib/billing/invoices/invoice-filters"
import { formatEuro } from "@/lib/billing/money"
import { PAYMENT_METHOD_LABEL } from "@/lib/billing/invoices/invoice-schemas"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { InvoiceStatusBadge } from "@/components/factures/InvoiceStatusBadge"
import { isInvoiceImportEnabled } from "@/lib/invoice-import/invoice-import-feature-flag"
import { listImportedInvoices } from "@/lib/invoice-import/import.service"
import { STATUS_LABEL as IMPORTED_STATUS_LABEL } from "@/lib/invoice-import/format"
import { combineTotals, computeImportedTotals } from "@/lib/invoice-import/imported-totals"
import { loadImportedTotalsRows } from "@/lib/invoice-import/status-update.service"

const dateFr = new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" })
const STATUSES = [["", "Tous les statuts"], ["DRAFT", "Brouillon"], ["SENT", "Émise"], ["PARTIAL", "Partiellement payée"], ["PAID", "Payée"], ["CANCELLED", "Annulée"]]

export async function InvoicesPageC2({ ctx, searchParams }: { ctx: BillingContext; searchParams: Record<string, string | string[] | undefined> }) {
  const f = invoiceFiltersFromParams(searchParams)
  const importEnabled = isInvoiceImportEnabled() // SPEC-INVOICE-IMPORT-001 : OFF ⇒ page strictement identique à avant.
  const now = new Date()
  const [list, summary, clients, importedCount, importedRows] = await Promise.all([
    listInvoices(prisma, ctx.companyId, f), invoiceSummary(prisma, ctx.companyId, now),
    prisma.client.findMany({ where: { companyId: ctx.companyId, active: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    importEnabled ? prisma.importedInvoice.count({ where: { companyId: ctx.companyId } }) : Promise.resolve(0),
    importEnabled ? loadImportedTotalsRows(prisma, ctx.companyId, todayUtc(now)) : Promise.resolve(null),
  ])
  // Amendement SPEC-INVOICE-IMPORT-001 §5 : les pièces importées « Payée » / « Émise » / « En retard » entrent dans les totaux,
  // affichés séparément (Planificator / Importées). Statuts non précisés, partiels et annulés : hors totaux, comptés à part.
  const importedTotals = importedRows && importedRows.length > 0 ? computeImportedTotals(importedRows, todayUtc(now)) : null
  const totals = combineTotals(summary, importedTotals)
  const excluded = importedTotals ? importedTotals.excluded.unknown + importedTotals.excluded.partial + importedTotals.excluded.cancelled : 0
  const split = (native: bigint, imp: bigint | undefined) => importedTotals && imp !== undefined ? <p className="mt-1 text-xs text-slate-500 tabular-nums">Planificator {formatEuro(native)} · Importées {formatEuro(imp)}</p> : null
  // Factures importées d'un autre logiciel : listées sous la liste (même recherche et même client).
  // Filtre client borné à la société (clé composite client/société).
  const imported = importEnabled && importedCount > 0
    ? await listImportedInvoices(prisma, ctx.companyId, { clientId: f.raw.client || undefined, q: f.raw.q || undefined, page: 1 })
    : null
  const query = new URLSearchParams(Object.entries(f.raw).filter(([k, v]) => v && k !== "page")).toString()
  const pages = Math.max(1, Math.ceil(list.total / list.pageSize))

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><h1 className="flex items-center gap-2 text-2xl font-bold text-slate-900"><FileText className="h-6 w-6 text-pf-primary-ink" /> Factures</h1><p className="mt-1 text-sm text-slate-500">{list.total} document{list.total > 1 ? "s" : ""}</p></div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" asChild><Link href="/factures/parametres"><Settings className="h-4 w-4" /> Paramètres</Link></Button>
          <Button variant="outline" asChild><Link href="/devis">Devis</Link></Button>
          {importEnabled && <Button variant="outline" asChild><Link href="/factures/import"><Upload className="h-4 w-4" /> Importer des factures</Link></Button>}
          <Button asChild><Link href="/factures/nouvelle"><Plus className="h-4 w-4" /> Nouvelle facture</Link></Button>
        </div>
      </div>
      {importEnabled && importedCount > 0 && <p className="text-sm text-slate-600"><Link className="text-pf-primary-ink underline" href="/factures/importees">{importedCount} facture{importedCount > 1 ? "s" : ""} importée{importedCount > 1 ? "s" : ""} d’un autre logiciel</Link> (incluses dans les totaux ci-dessous, ligne « Importées », et listées sous les factures Planificator){excluded > 0 && importedTotals ? <> — <strong>{excluded}</strong> hors totaux : {[
        importedTotals.excluded.unknown ? `${importedTotals.excluded.unknown} au statut non précisé` : "",
        importedTotals.excluded.partial ? `${importedTotals.excluded.partial} partiellement payée(s) (montant réglé inconnu)` : "",
        importedTotals.excluded.cancelled ? `${importedTotals.excluded.cancelled} annulée(s)` : "",
      ].filter(Boolean).join(", ")}</> : null}.</p>}
      <div className="grid gap-3 sm:grid-cols-3">
        <Card><CardContent className="p-4"><p className="text-xs uppercase text-slate-500">Total encaissé</p><p className="mt-1 text-2xl font-semibold text-green-700 tabular-nums">{formatEuro(totals.total.collectedCents)}</p>{split(summary.collectedCents, importedTotals?.collectedCents)}</CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-xs uppercase text-slate-500">Total dû</p><p className="mt-1 text-2xl font-semibold text-blue-700 tabular-nums">{formatEuro(totals.total.dueCents)}</p><p className="text-xs text-slate-500">{totals.total.openCount} facture{totals.total.openCount > 1 ? "s" : ""} en attente</p>{split(summary.dueCents, importedTotals?.dueCents)}</CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-xs uppercase text-slate-500">En retard</p><p className="mt-1 text-2xl font-semibold text-red-700 tabular-nums">{formatEuro(totals.total.overdueCents)}</p><p className="text-xs text-slate-500">{totals.total.overdueCount} facture{totals.total.overdueCount > 1 ? "s" : ""}</p>{split(summary.overdueCents, importedTotals?.overdueCents)}</CardContent></Card>
      </div>
      <Card><CardContent className="p-4">
        {/* Barre de filtres en flex : chaque champ garde une largeur lisible et passe à la ligne au lieu d'être tronqué. */}
        <form method="get" className="flex flex-wrap items-end gap-2">
          <Input name="q" placeholder="N° ou client" defaultValue={f.raw.q} className="min-w-48 flex-[2_1_12rem]" aria-label="Recherche" />
          <select name="statut" defaultValue={f.raw.statut} className="h-10 min-w-40 flex-[1_1_10rem] rounded-md border border-input bg-background px-3 text-sm" aria-label="Statut">{STATUSES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          <select name="client" defaultValue={f.raw.client} className="h-10 min-w-40 flex-[1_1_10rem] rounded-md border border-input bg-background px-3 text-sm" aria-label="Client"><option value="">Tous les clients</option>{clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
          <label className="grid gap-1 text-xs text-slate-500">Du<Input name="du" type="date" defaultValue={f.raw.du} className="w-40" aria-label="Du" /></label>
          <label className="grid gap-1 text-xs text-slate-500">Au<Input name="au" type="date" defaultValue={f.raw.au} className="w-40" aria-label="Au" /></label>
          <label className="flex h-10 items-center gap-2 whitespace-nowrap text-sm"><input type="checkbox" name="retard" value="1" defaultChecked={f.raw.retard === "1"} /> En retard</label>
          <Button type="submit" variant="secondary" className="shrink-0">Filtrer</Button>
        </form>
      </CardContent></Card>
      <Card><CardContent className="overflow-x-auto p-0">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500"><tr><th className="px-3 py-2">N°</th><th className="px-3 py-2">Client</th><th className="px-3 py-2">Date</th><th className="hidden px-3 py-2 md:table-cell">Échéance</th><th className="px-3 py-2 text-right">Montant TTC</th><th className="hidden px-3 py-2 text-right md:table-cell">Payé</th><th className="px-3 py-2 text-right">Reste à payer</th><th className="hidden px-3 py-2 lg:table-cell">Paiement</th><th className="px-3 py-2">Statut</th></tr></thead>
          <tbody>
            {list.rows.length === 0 && <tr><td colSpan={9} className="px-3 py-8 text-center text-slate-400">Aucune facture.</td></tr>}
            {list.rows.map((i) => (
              <tr key={i.id} className={`border-t hover:bg-slate-50 ${i.overdue ? "bg-red-50/40" : ""}`}>
                <td className="whitespace-nowrap px-3 py-2 font-medium"><Link href={`/factures/${i.id}`} className="text-pf-primary-ink hover:underline">{i.number}</Link>{i.quoteNumber && <div className="text-xs text-slate-400">devis {i.quoteNumber}</div>}</td>
                <td className="px-3 py-2">{i.clientName}<div className="text-xs text-slate-400">{i.worksiteName}</div></td>
                <td className="px-3 py-2">{i.status === "DRAFT" ? "—" : dateFr.format(i.issueDate)}</td>
                <td className="hidden px-3 py-2 md:table-cell">{i.dueDate && i.kind !== "CREDIT_NOTE" ? dateFr.format(i.dueDate) : "—"}</td>
                <td className="px-3 py-2 text-right tabular-nums">{i.kind === "CREDIT_NOTE" ? "−" : ""}{formatEuro(i.totalTTCCents)}</td>
                <td className="hidden px-3 py-2 text-right tabular-nums md:table-cell">{i.kind === "CREDIT_NOTE" ? "—" : formatEuro(i.paidCents)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{i.kind === "CREDIT_NOTE" || i.status === "DRAFT" || i.status === "CANCELLED" ? "—" : formatEuro(i.remainingCents)}</td>
                <td className="hidden px-3 py-2 lg:table-cell">{i.lastPaymentMethod ? PAYMENT_METHOD_LABEL[i.lastPaymentMethod] ?? i.lastPaymentMethod : "—"}</td>
                <td className="px-3 py-2"><InvoiceStatusBadge status={i.status} kind={i.kind} overdue={i.overdue} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        {pages > 1 && <div className="flex items-center justify-between border-t px-3 py-2 text-sm"><span>Page {list.page} / {pages}</span><div className="flex gap-2">{list.page > 1 && <Link className="underline" href={`/factures?${query}&page=${list.page - 1}`}>Précédente</Link>}{list.page < pages && <Link className="underline" href={`/factures?${query}&page=${list.page + 1}`}>Suivante</Link>}</div></div>}
      </CardContent></Card>
      {imported && <Card><CardContent className="p-0">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2">
          <h2 className="text-sm font-semibold text-slate-800">Factures importées d’un autre logiciel ({imported.total})</h2>
          <Link className="text-sm text-pf-primary-ink underline" href="/factures/importees">Tout voir et filtrer</Link>
        </div>
        <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500"><tr><th className="px-3 py-2">N°</th><th className="px-3 py-2">Client</th><th className="px-3 py-2">Date</th><th className="hidden px-3 py-2 md:table-cell">Échéance</th><th className="px-3 py-2 text-right">Montant TTC</th><th className="px-3 py-2">Statut</th><th className="px-3 py-2">PDF</th></tr></thead>
          <tbody>
            {imported.rows.length === 0 && <tr><td colSpan={7} className="px-3 py-6 text-center text-slate-400">Aucune facture importée pour cette recherche.</td></tr>}
            {imported.rows.map((i) => (
              <tr key={i.id} className="border-t hover:bg-slate-50">
                <td className="px-3 py-2 font-medium">{i.number}<span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">Importée</span>{i.kind === "CREDIT_NOTE" && <span className="ml-1 rounded-full bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-700">Avoir</span>}</td>
                <td className="px-3 py-2">{i.clientName}{i.worksiteName && <div className="text-xs text-slate-400">{i.worksiteName}</div>}</td>
                <td className="px-3 py-2">{dateFr.format(i.issueDate)}</td>
                <td className="hidden px-3 py-2 md:table-cell">{i.dueDate ? dateFr.format(i.dueDate) : "—"}</td>
                <td className="px-3 py-2 text-right tabular-nums">{i.kind === "CREDIT_NOTE" ? "−" : ""}{formatEuro(i.totalTTCCents)}</td>
                <td className="px-3 py-2">{IMPORTED_STATUS_LABEL[i.status]}</td>
                <td className="px-3 py-2">{i.hasFile ? <a className="underline" href={`/factures/importees/${i.id}/pdf`} target="_blank" rel="noopener noreferrer">Ouvrir</a> : <span className="text-slate-400">—</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
        {imported.total > imported.rows.length && <p className="border-t px-3 py-2 text-sm text-slate-600">{imported.rows.length} sur {imported.total} affichées. <Link className="text-pf-primary-ink underline" href="/factures/importees">Voir toutes les factures importées</Link></p>}
      </CardContent></Card>}
    </div>
  )
}
