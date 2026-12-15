import type { Metadata } from "next"
import Link from "next/link"
import { prisma } from "@/lib/prisma"
import { requireAccountingPage, dateFr } from "@/lib/accounting/ui/page-context"
import { searchParam } from "@/lib/accounting/ui/labels"
import { listBankImports, listBankTransactions, loadOpenItems, matchCandidates } from "@/lib/accounting/c5/bank.service"
import { formatEuro } from "@/lib/billing/money"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { BankImportDialog } from "@/components/comptabilite/BankImportDialog"
import { AutoReconcileButton, CollisionButtons, MatchButtons } from "@/components/comptabilite/C5Actions"
import { BankAccountCard, type BankAccountCardProps } from "@/components/comptabilite/BankAccountCard"
import { isBankAccountVerificationEnabled } from "@/lib/invoice-import/invoice-import-feature-flag"
import { bankFailureLabel, getBankAccountPanel } from "@/lib/bank-verification/bank-account.service"
import { PROVIDER_BLOCKED_MESSAGE, resolveBankVerificationProvider } from "@/lib/bank-verification/provider"

// Lecture d'un relevé PDF scanné par reconnaissance : jusqu'à quelques minutes.
export const maxDuration = 300
export const metadata: Metadata = { title: "Comptabilité — Banque et rapprochement" }
const STATUS: Record<string, string> = { PENDING: "À rapprocher", MATCHED: "Rapprochée", IGNORED: "Ignorée" }
// SPEC-BANK-VERIF-001 : message affiché au retour du parcours (le statut réel vient toujours de la base, jamais de ce paramètre).
const VERIFICATION_NOTICE: Record<string, NonNullable<BankAccountCardProps["notice"]>> = {
  ok: { tone: "ok", text: "Le prestataire a confirmé le compte." },
  echec: { tone: "error", text: "La vérification n’a pas abouti." },
  attente: { tone: "warn", text: "Le prestataire n’a pas encore répondu. Relancez la vérification plus tard." },
  invalide: { tone: "error", text: "Lien de vérification invalide ou expiré : relancez la vérification." },
  indisponible: { tone: "warn", text: "Vérification indisponible." },
  erreur: { tone: "error", text: "Erreur pendant la vérification. Réessayez." },
}

export default async function BanquePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireAccountingPage()
  const sp = await searchParams
  const st = searchParam(sp.statut)
  const status = st === "PENDING" || st === "MATCHED" || st === "IGNORED" ? st : "PENDING"
  const q = (searchParam(sp.q) ?? "").trim().slice(0, 100)
  const sens = searchParam(sp.sens), nature = searchParam(sp.nature)
  const direction = sens === "in" || sens === "out" ? sens : undefined
  const kind = nature === "card" || nature === "other" ? nature : undefined
  const imports = await listBankImports(prisma, ctx)
  const importId = imports.find((i) => i.id === searchParam(sp.releve))?.id
  const list = await listBankTransactions(prisma, ctx, { status, page: Number(searchParam(sp.page) ?? 1) || 1, q, direction, nature: kind, importId })
  const filtered = Boolean(q || direction || kind || importId)
  // Liens (onglets, pagination) : les filtres en cours sont conservés.
  const href = (o: { statut?: string; page?: number }) => { const u = new URLSearchParams({ statut: o.statut ?? status }); if (q) u.set("q", q); if (direction) u.set("sens", direction); if (kind) u.set("nature", kind); if (importId) u.set("releve", importId); if (o.page && o.page > 1) u.set("page", String(o.page)); return `/comptabilite/banque?${u.toString()}` }
  const selectClass = "h-9 rounded-md border border-input bg-background px-2 text-sm"
  // Propositions de rapprochement pour TOUTES les lignes de la page (100) : les pièces ouvertes sont chargées une seule fois.
  const openItems = status === "PENDING" && list.rows.length > 0 ? await loadOpenItems(prisma, ctx) : null
  const candidates = openItems ? await Promise.all(list.rows.map((r) => matchCandidates(prisma, ctx, r.id, openItems))) : []
  // SPEC-BANK-VERIF-001 : drapeau OFF ⇒ page strictement identique à avant.
  let bankCard: BankAccountCardProps | null = null
  if (isBankAccountVerificationEnabled()) {
    const { account, companyName } = await getBankAccountPanel(prisma, ctx)
    const provider = resolveBankVerificationProvider()
    bankCard = {
      account: account ? { ibanMasked: account.ibanMasked, holderName: account.holderName, status: account.status, provider: account.provider === "sandbox" ? "le simulateur d’essai (non probant)" : account.provider, verifiedAt: account.verifiedAt ? dateFr.format(account.verifiedAt) : null, verifiedHolderName: account.verifiedHolderName, failureLabel: bankFailureLabel(account.failureCode), version: account.version, differsFromInvoiceIban: account.differsFromInvoiceIban } : null,
      defaultHolder: companyName, providerBlocked: provider.ok ? null : PROVIDER_BLOCKED_MESSAGE[provider.reason], notice: VERIFICATION_NOTICE[searchParam(sp.verification) ?? ""] ?? null,
    }
  }
  return (
    <div className="space-y-4">
      {bankCard && <BankAccountCard {...bankCard} />}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-2 text-sm">{(["PENDING", "MATCHED", "IGNORED"] as const).map((s) => <Link key={s} href={href({ statut: s })} className={`rounded-md px-3 py-1.5 ${status === s ? "bg-pf-primary-soft font-medium text-pf-primary-ink" : "bg-slate-100 text-slate-700"}`}>{STATUS[s]} ({list.counts[s] ?? 0})</Link>)}</div>
        <div className="flex gap-2"><BankImportDialog /><AutoReconcileButton /></div>
      </div>
      <form method="get" action="/comptabilite/banque" className="flex flex-wrap items-center gap-2">
        <input type="hidden" name="statut" value={status} />
        <input type="search" name="q" defaultValue={q} placeholder="Rechercher un libellé (nom, salaire, loyer…)" className="h-9 min-w-56 flex-1 rounded-md border border-input bg-background px-3 text-sm" />
        <select name="nature" defaultValue={kind ?? ""} className={selectClass} aria-label="Nature"><option value="">Toutes les opérations</option><option value="other">Hors carte (virements, prélèvements…)</option><option value="card">Paiements par carte</option></select>
        <select name="sens" defaultValue={direction ?? ""} className={selectClass} aria-label="Sens"><option value="">Entrées et sorties</option><option value="in">Entrées</option><option value="out">Sorties</option></select>
        <select name="releve" defaultValue={importId ?? ""} className={`${selectClass} max-w-56`} aria-label="Relevé"><option value="">Tous les relevés</option>{imports.map((i) => <option key={i.id} value={i.id}>{i.fileName}</option>)}</select>
        <Button type="submit" variant="outline">Filtrer</Button>
        {filtered && <Button variant="link" asChild><Link href={`/comptabilite/banque?statut=${status}`}>Effacer</Link></Button>}
      </form>
      {imports.length > 0 && (
        <details className="rounded-lg border bg-white text-sm">
          <summary className="cursor-pointer px-3 py-2 font-medium">Relevés importés ({imports.length}){imports.some((i) => i.collisions > 0) ? " — des doublons possibles sont à confirmer" : ""}</summary>
          <div className="overflow-x-auto border-t"><table className="w-full text-sm"><thead className="bg-slate-50 text-left text-xs text-slate-500"><tr><th className="px-3 py-2">Relevé</th><th className="px-3 py-2">Période</th><th className="px-3 py-2 text-right">Opérations</th><th className="px-3 py-2 text-right">Sorties</th><th className="px-3 py-2 text-right">Entrées</th></tr></thead>
            <tbody>{imports.map((i) => (
              <tr key={i.id} className="border-t align-top">
                <td className="px-3 py-2"><Link className="underline" href={`/comptabilite/banque?statut=${status}&releve=${i.id}`}>{i.fileName}</Link><div className="text-xs text-slate-400">importé le {dateFr.format(i.importedAt)}</div>{i.collisions > 0 && <div className="text-xs text-amber-700">{i.collisions} opération(s) déjà présentes dans un autre relevé : à confirmer comme doublons.</div>}</td>
                <td className="px-3 py-2">{i.from && i.to ? `${dateFr.format(i.from)} – ${dateFr.format(i.to)}` : "—"}</td>
                <td className="px-3 py-2 text-right tabular-nums">{i.count}</td>
                <td className="px-3 py-2 text-right tabular-nums text-red-700">{formatEuro(-i.debitCents)}</td>
                <td className="px-3 py-2 text-right tabular-nums text-green-700">{formatEuro(i.creditCents)}</td>
              </tr>))}</tbody></table></div>
        </details>
      )}
      <Card><CardContent className="p-0">
        <table className="w-full text-sm"><thead className="bg-slate-50 text-left text-xs text-slate-500"><tr><th className="px-3 py-2">Date</th><th className="px-3 py-2">Libellé</th><th className="px-3 py-2 text-right">Montant</th><th className="px-3 py-2">Rapprochement</th></tr></thead>
          <tbody>
            {list.rows.length === 0 && <tr><td colSpan={4} className="px-3 py-8 text-center text-slate-400">{filtered ? "Aucune opération ne correspond à ces filtres." : "Aucune opération. Importez un relevé (PDF, CSV, Excel, OFX…)."}</td></tr>}
            {list.rows.map((r, i) => { const c = candidates[i]; return (
              <tr key={r.id} className="border-t align-top">
                <td className="px-3 py-2">{dateFr.format(r.date)}</td>
                <td className="px-3 py-2">{r.label}{r.reference && <div className="text-xs text-slate-400">réf. {r.reference}</div>}{r.externalId && <div className="text-xs text-slate-400">id banque {r.externalId}</div>}{r.collisionOfId && !r.collisionResolution && <div className="text-xs text-amber-700">Collision d’identité : tuple identique à une opération déjà importée{r.collisionOf ? ` (relevé ${r.collisionOf.import.fileName}, occurrence ${r.collisionOf.occurrence})` : ""} — relevés qui se chevauchent ou second mouvement réel ? Décision explicite requise avant tout rapprochement.</div>}{r.collisionResolution && <div className="text-xs text-slate-500">Collision résolue : {r.collisionResolution === "DUPLICATE" ? "doublon" : "opération distincte"}.</div>}{r.identityAmbiguous && !(r.collisionOfId && !r.collisionResolution) && <div className="text-xs text-amber-700">Identité ambiguë (opération n° {r.occurrence} d’un même tuple dans le relevé) : rapprochement manuel uniquement.</div>}</td>
                <td className={`px-3 py-2 text-right tabular-nums ${r.amountCents < BigInt(0) ? "text-red-700" : "text-green-700"}`}>{formatEuro(r.amountCents)}</td>
                <td className="px-3 py-2">
                  {r.status === "MATCHED" && (r.matchedInvoice ? <Link className="underline" href={`/factures/${r.matchedInvoice.id}`}>Facture {r.matchedInvoice.number}</Link> : r.matchedSupplierInvoice ? <span>Fournisseur {r.matchedSupplierInvoice.supplierName} — {r.matchedSupplierInvoice.number}</span> : "Rapprochée")}
                  {r.status === "IGNORED" && <span className="text-slate-500">Ignorée{r.notes ? ` — ${r.notes}` : ""}</span>}
                  {r.status === "PENDING" && r.collisionOfId && !r.collisionResolution && <CollisionButtons transactionId={r.id} importId={r.importId} />}
                  {r.status === "PENDING" && !(r.collisionOfId && !r.collisionResolution) && c && <MatchButtons transactionId={r.id} invoices={c.invoices.slice(0, 20).map((x) => ({ id: x.id, number: x.number, label: `${x.clientName} · reste ${formatEuro(x.remainingCents)}${x.exact ? " ✓" : ""}` }))} supplierInvoices={c.supplierInvoices.slice(0, 20).map((x) => ({ id: x.id, number: x.number, label: `${x.supplierName} · ${formatEuro(x.totalTTCCents)}${x.exact ? " ✓" : ""}` }))} />}
                </td>
              </tr>) })}
          </tbody></table>
        {list.total > list.pageSize && <div className="flex justify-between border-t px-3 py-2 text-sm"><span>Page {list.page} / {Math.ceil(list.total / list.pageSize)}</span><div className="flex gap-2">{list.page > 1 && <Button variant="link" asChild><Link href={href({ page: list.page - 1 })}>Précédente</Link></Button>}{list.page * list.pageSize < list.total && <Button variant="link" asChild><Link href={href({ page: list.page + 1 })}>Suivante</Link></Button>}</div></div>}
      </CardContent></Card>
    </div>
  )
}
