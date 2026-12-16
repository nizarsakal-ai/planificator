import type { Metadata } from "next"
import { Fragment } from "react"
import Link from "next/link"
import { prisma } from "@/lib/prisma"
import { requireAccountingPage, dateFr } from "@/lib/accounting/ui/page-context"
import { searchParam } from "@/lib/accounting/ui/labels"
import { CATEGORY_LABEL, findValidatedDuplicates, isCancelledSupplierInvoice, listSupplierInvoices } from "@/lib/accounting/c5/supplier-invoice.service"
import { formatEuro } from "@/lib/billing/money"
import { isBillingOcrEnabled } from "@/lib/billing/billing-feature-flag"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { isFutureInvoiceDate, supplierRowAction } from "@/lib/accounting/ui/supplier-row-action"
import { supplierExportHref, supplierListHref } from "@/lib/accounting/ui/supplier-export"
import { SupplierQuickValidateButton } from "@/components/comptabilite/SupplierQuickValidateButton"
import { SuperPdpImportButton } from "@/components/comptabilite/SuperPdpImportButton"
import { transmissionAvailability } from "@/lib/billing/einvoice/transmission.service"

export const metadata: Metadata = { title: "Comptabilité — Factures fournisseurs" }
// Liste groupée par mois (date de facture, UTC comme les autres dates comptables).
const monthFr = new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" })
const depositFr = new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Europe/Paris" })
const monthKey = (d: Date) => d.toISOString().slice(0, 7)
const STATUS: Record<string, { label: string; cls: string }> = { PENDING: { label: "À valider", cls: "bg-amber-50 text-amber-700" }, VALIDATED: { label: "Validée", cls: "bg-green-50 text-green-700" }, REJECTED: { label: "Rejetée", cls: "bg-red-50 text-red-600" }, CANCELLED: { label: "Annulée", cls: "bg-slate-100 text-slate-600" } }

export default async function FournisseursPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireAccountingPage()
  const sp = await searchParams
  const st = searchParam(sp.statut)
  const status = st === "PENDING" || st === "VALIDATED" || st === "REJECTED" || st === "ALL" ? st : undefined
  const q = searchParam(sp.q) ?? ""
  // Tri « derniers dépôts » : un lot scanné porte souvent des dates de facture anciennes et se retrouvait loin sous le mois courant.
  const sort = searchParam(sp.tri) === "depot" ? "DEPOSIT" as const : undefined
  // Lot PA3 : bouton de récupération seulement quand la société a connecté son compte Super PDP.
  const superPdpConnected = (await transmissionAvailability(prisma, ctx.companyId)) === "CONNECTED"
  const list = await listSupplierInvoices(prisma, ctx, { search: q || undefined, status, sort, page: Number(searchParam(sp.page) ?? 1) || 1 })
  // Doublons : une facture non validée qui porte le numéro d'une facture VALIDÉE du même fournisseur est signalée (lecture seule).
  const pendingOrRejected = list.rows.filter((s) => s.status !== "VALIDATED")
  const duplicateIds = await findValidatedDuplicates(prisma, ctx, pendingOrRejected.map((s) => ({ number: s.number, supplierName: s.supplierName, siret: s.siret, totalTTCCents: s.totalTTCCents })), pendingOrRejected.map((s) => s.id))
  const duplicateOf = new Map(pendingOrRejected.flatMap((s, i) => duplicateIds[i] ? [[s.id, duplicateIds[i]!] as const] : []))
  const now = new Date()
  const pageCount = Math.max(1, Math.ceil(list.total / list.pageSize))
  const pageHref = (n: number) => supplierListHref({ q, status, sort, page: n })
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <form method="get" className="flex flex-wrap gap-2"><Input name="q" placeholder="Fournisseur, n°, SIRET / SIREN" defaultValue={q} className="w-64" aria-label="Recherche" />
          <select name="statut" defaultValue={status ?? ""} className="h-10 rounded-md border border-input bg-background px-3 text-sm" aria-label="Statut"><option value="">Actives (hors rejetées et annulées)</option><option value="ALL">Toutes, rejetées et annulées comprises</option><option value="PENDING">À valider</option><option value="VALIDATED">Validées</option><option value="REJECTED">Rejetées ou annulées</option></select>
          <select name="tri" defaultValue={sort ? "depot" : ""} className="h-10 rounded-md border border-input bg-background px-3 text-sm" aria-label="Tri"><option value="">Par date de facture</option><option value="depot">Derniers dépôts en premier</option></select>
          <Button type="submit" variant="secondary">Filtrer</Button></form>
        {/* Export comptable : CSV des factures correspondant aux filtres actifs (toutes pages), téléchargé via <a> (pas de navigation client). */}
        <div className="flex flex-wrap gap-2">
          {superPdpConnected && <SuperPdpImportButton />}
          <Button asChild variant="outline"><a href={supplierExportHref({ q, status })}>Export comptable</a></Button>
          <Button asChild><Link href="/comptabilite/fournisseurs/nouvelle">Scanner / importer une facture</Link></Button>
        </div>
      </div>
      <p className="text-xs text-slate-500">Extraction automatique (OCR Claude) : {isBillingOcrEnabled() ? "activée" : "désactivée — saisie manuelle après import du fichier"}. Les valeurs extraites doivent toujours être vérifiées avant validation.</p>
      {/* 29/10/2026 — retours Nizar (« le bouton à côté de À valider », puis « dissocier Vérifier de Valider ») : dans la cellule Statut, à côté
          du badge, un lien « Vérifier » ouvre la fiche et, pour une facture à valider, un bouton distinct « Valider » appelle DIRECTEMENT
          l'action serveur existante (sans navigation ni confirmation supplémentaire ; gardes, imputation, transaction et anti-doublons
          inchangés côté serveur). « Consulter » pour les autres statuts. « Rejeter » reste sur la fiche. Tableau défilable sur petit écran ;
          la cellule Statut reste visible à toutes les largeurs : côte à côte dès `sm` (flex-nowrap), repli autorisé sur mobile. */}
      <Card><CardContent className="p-0">
        <div className="overflow-x-auto">
        <table className="w-full text-sm"><thead className="bg-slate-50 text-left text-xs text-slate-500"><tr><th className="px-3 py-2">Fournisseur</th><th className="hidden px-3 py-2 sm:table-cell">N°</th><th className="hidden px-3 py-2 sm:table-cell">Date</th><th className="hidden px-3 py-2 text-right lg:table-cell">HT</th><th className="hidden px-3 py-2 text-right lg:table-cell">TVA</th><th className="px-3 py-2 text-right">TTC</th><th className="hidden px-3 py-2 md:table-cell">Compte de charge</th><th className="px-3 py-2">Statut</th></tr></thead>
          <tbody>
            {list.rows.length === 0 && <tr><td colSpan={8} className="px-3 py-8 text-center text-slate-400">Aucune facture fournisseur.</td></tr>}
            {list.rows.map((s, i) => <Fragment key={s.id}>
              {!sort && (i === 0 || monthKey(list.rows[i - 1]!.date) !== monthKey(s.date)) && <tr className="border-t bg-slate-50/60"><td colSpan={8} className="px-3 py-1.5 text-xs font-semibold text-slate-700 first-letter:">{monthFr.format(s.date)}</td></tr>}
              <tr className="border-t hover:bg-slate-50">
              <td className="px-3 py-2"><Link className="font-medium text-pf-primary-ink hover:underline" href={`/comptabilite/fournisseurs/${s.id}`}>{s.supplier?.name ?? s.supplierName}</Link>{s.siret && <div className="text-xs text-slate-400">SIRET {s.siret}</div>}<div className="text-xs text-slate-500 sm:hidden">{s.number} · {dateFr.format(s.date)}</div>{sort && <div className="text-xs text-slate-400">déposée le {depositFr.format(s.createdAt)}</div>}</td>
              <td className="hidden px-3 py-2 sm:table-cell">{s.number}</td><td className="hidden px-3 py-2 sm:table-cell">{dateFr.format(s.date)}</td>
              <td className="hidden px-3 py-2 text-right tabular-nums lg:table-cell">{formatEuro(s.totalHTCents)}</td><td className="hidden px-3 py-2 text-right tabular-nums lg:table-cell">{formatEuro(s.vatCents)}</td><td className="px-3 py-2 text-right tabular-nums">{formatEuro(s.totalTTCCents)}</td>
              <td className="hidden px-3 py-2 md:table-cell">{s.expenseAccount ? `${s.expenseAccount.number} ${s.expenseAccount.label}` : s.category ? CATEGORY_LABEL[s.category] : "—"}</td>
              <td className="px-3 py-2">{(() => { const a = supplierRowAction({ id: s.id, status: s.status, number: s.number, supplierName: s.supplier?.name ?? s.supplierName }); const st = STATUS[isCancelledSupplierInvoice(s) ? "CANCELLED" : s.status]; const row = (<>
                  <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${st?.cls}`}>{st?.label ?? s.status}</span>
                  <Button asChild size="sm" variant={a.variant} className="h-auto min-h-8 max-w-[9.5rem] whitespace-normal py-1 text-left leading-tight sm:max-w-none sm:whitespace-nowrap"><Link href={a.href} aria-label={a.ariaLabel}>{a.label}</Link></Button>
                </>); return a.quickValidate && a.validateAriaLabel
                ? <SupplierQuickValidateButton id={s.id} expenseAccountId={s.expenseAccountId} ariaLabel={a.validateAriaLabel} verifyHref={a.href}>{row}</SupplierQuickValidateButton>
                : <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap sm:whitespace-nowrap">{row}</div>
              })()}{s.paidAt && <div className="mt-1 text-xs text-slate-400">payée {dateFr.format(s.paidAt)}</div>}
                {(s.status === "PENDING" || s.status === "VALIDATED") && isFutureInvoiceDate(s.date, now) && <Link href={`/comptabilite/fournisseurs/${s.id}`} className="mt-1 inline-block rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800 hover:underline">Date dans le futur : à vérifier</Link>}
                {duplicateOf.has(s.id) && <Link href={`/comptabilite/fournisseurs/${duplicateOf.get(s.id)}`} className={`mt-1 inline-block rounded-full px-2 py-0.5 text-xs font-medium hover:underline ${s.status === "PENDING" ? "bg-amber-50 text-amber-800" : "bg-slate-100 text-slate-600"}`}>{s.status === "PENDING" ? "Doublon probable : déjà validée" : "Doublon de la facture validée"}</Link>}</td>
            </tr></Fragment>)}
          </tbody></table>
        </div>
        {/* 09/12/2026 : sans liens de page, les factures au-delà des 50 premières (triées par date de facture) restaient introuvables. */}
        {list.total > list.pageSize && <nav aria-label="Pages des factures fournisseurs" className="flex flex-wrap items-center justify-between gap-2 border-t px-3 py-2 text-sm">
          <span>Page {list.page} / {pageCount} · {list.total} factures</span>
          <span className="flex gap-2">
            {list.page > 1 && <Button asChild size="sm" variant="outline"><Link href={pageHref(list.page - 1)}>Précédente</Link></Button>}
            {list.page < pageCount && <Button asChild size="sm" variant="outline"><Link href={pageHref(list.page + 1)}>Suivante</Link></Button>}
          </span>
        </nav>}
      </CardContent></Card>
    </div>
  )
}
